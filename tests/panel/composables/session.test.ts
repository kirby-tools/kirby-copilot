// @vitest-environment happy-dom
import type { MockLanguageModelV4 } from 'ai/test'
import type { SessionSink } from '../../../src/panel/composables/session'
import { Output } from 'ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { z } from 'zod'
import {
  activeSession,
  endActiveSession,
  startSession,
} from '../../../src/panel/composables/session'
import { RETRY_USER_PROMPT } from '../../../src/panel/constants'
import { createAnswerModel } from '../helpers/mock-model'

const panel = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>()

  return {
    isLoading: false,
    view: { title: 'Test Page', path: 'pages/home' },
    language: { code: null as string | null, name: null },
    t: (key: string) => key,
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    events: {
      on: (event: string, listener: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set())
        listeners.get(event)!.add(listener)
      },
      off: (event: string, listener: () => void) => listeners.get(event)?.delete(listener),
      emit: (event: string) => listeners.get(event)?.forEach((listener) => listener()),
    },
  }
})

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  const { createGlobalState } = await importOriginal<typeof import('kirbyuse')>()
  const { reactive } = await import('vue')
  // Reactive, so that the session sees the view change.
  const reactivePanel = reactive(panel)
  Object.assign(panel, { reactive: reactivePanel })

  return {
    ...baseKirbyuseMock(),
    createGlobalState,
    usePanel: () => reactivePanel,
    useContent: () => ({ currentContent: { value: {} } }),
  }
})

// Load the real AI SDK so runs stream through the same code path as production.
vi.mock('../../../src/panel/utils/ai', () => ({
  loadAIModule: () => import('ai'),
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: () =>
    Promise.resolve({
      config: {
        skills: [
          { id: 'brand-voice', label: 'Brand Voice', instructions: 'Write casually.' },
          { id: 'be-brief', label: 'Be Brief', instructions: 'Use few words.' },
        ],
      },
    }),
}))

function createSink(overrides: Partial<SessionSink> = {}) {
  const shownResults: { result: unknown; isFinal: boolean }[] = []
  const sink: SessionSink = {
    render: (result, { isFinal }) => {
      shownResults.push({ result, isFinal })
    },
    ...overrides,
  }

  return { sink, shownResults }
}

function reactivePanel() {
  return (panel as typeof panel & { reactive: typeof panel }).reactive
}

function conversation(model: MockLanguageModelV4, runIndex: number) {
  return model.doStreamCalls[runIndex]!.prompt.filter((message) => message.role !== 'system').map(
    (message) => [
      message.role,
      (message.content as { type: string; text: string }[])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join(''),
    ],
  )
}

function systemPrompt(model: MockLanguageModelV4, runIndex: number) {
  return model.doStreamCalls[runIndex]!.prompt.find((message) => message.role === 'system')!
    .content as string
}

beforeEach(() => {
  vi.clearAllMocks()
  activeSession.value?.end()
  panel.view.path = 'pages/home'
  panel.language.code = null
})

describe('run', () => {
  it('shows the text so far with every delta and saves the complete result', async () => {
    const { sink, shownResults } = createSink()
    const session = startSession({
      sink,
      streamOptions: { model: createAnswerModel('Silent\npond') },
    })

    await session.run('Write a haiku')

    expect(shownResults).toEqual([
      { result: 'Silent\n', isFinal: false },
      { result: 'Silent\npond', isFinal: false },
      { result: 'Silent\npond', isFinal: true },
    ])
    expect(session.results.value).toEqual([{ prompt: 'Write a haiku', isRetry: false }])
    expect(session.index.value).toBe(0)
  })

  it('sends a follow-up after the earlier prompts and results and replaces the result on screen', async () => {
    const { sink, shownResults } = createSink()
    const model = createAnswerModel('Silent pond', 'Pond')
    const session = startSession({
      sink,
      streamOptions: { model, selection: 'A frog' },
    })

    await session.run('Write a haiku')
    await session.run('Shorter')

    expect(conversation(model, 1)).toEqual([
      ['user', '<selection>\nA frog\n</selection>\n\nWrite a haiku'],
      ['assistant', 'Silent pond'],
      ['user', 'Shorter'],
    ])
    expect(shownResults.at(-1)).toEqual({ result: 'Pond', isFinal: true })
    expect(session.index.value).toBe(1)
  })

  it('sends the view content with the first prompt of a session alone', async () => {
    const { sink } = createSink()
    const model = createAnswerModel('Silent pond', 'Pond')
    const session = startSession({
      sink,
      streamOptions: { model },
      prepareRun: () => ({ viewContent: { title: 'Kyoto' } }),
    })

    await session.run('Write a haiku')
    await session.run('Shorter')

    expect(conversation(model, 1)).toEqual([
      ['user', 'Write a haiku\n\n<view_content>\n{"title":"Kyoto"}\n</view_content>'],
      ['assistant', 'Silent pond'],
      ['user', 'Shorter'],
    ])
  })

  it('folds a structured follow-up into the result it revises', async () => {
    const { sink, shownResults } = createSink({
      merge: (revisedResult, output) => ({ ...(revisedResult as object), ...(output as object) }),
    })
    const session = startSession({
      sink,
      streamOptions: {
        model: createAnswerModel('{"title":"Pond","text":"Silent"}', '{"title":"Lake"}'),
      },
      prepareRun: () => ({
        output: Output.object({
          schema: z.object({ title: z.string(), text: z.string().optional() }),
        }),
      }),
    })

    await session.run('Fill the fields')
    await session.run('Another title')

    expect(shownResults.at(-1)).toEqual({
      result: { title: 'Lake', text: 'Silent' },
      isFinal: true,
    })
  })

  it('calls off a run that prepareRun refuses', async () => {
    const { sink, shownResults } = createSink()
    const model = createAnswerModel('Silent pond')
    const session = startSession({ sink, streamOptions: { model }, prepareRun: () => false })

    expect(await session.run('Write a haiku')).toBe(false)
    expect(model.doStreamCalls).toHaveLength(0)
    expect(shownResults).toEqual([])
  })

  it('reports an error of prepareRun and leaves no result', async () => {
    const session = startSession({
      sink: createSink().sink,
      prepareRun: () => Promise.reject(new Error('Schema request failed')),
    })

    expect(await session.run('Write a haiku')).toBe(false)
    expect(panel.notification.error).toHaveBeenCalledOnce()
  })

  it('calls off a run aborted while prepareRun is pending', async () => {
    const model = createAnswerModel('Silent pond')
    let finishPreparing!: () => void
    const session = startSession({
      sink: createSink().sink,
      streamOptions: { model },
      prepareRun: () => new Promise((resolve) => (finishPreparing = () => resolve({}))),
    })

    const pendingRun = session.run('Write a haiku')
    session.abort()
    finishPreparing()

    expect(await pendingRun).toBe(false)
    expect(model.doStreamCalls).toHaveLength(0)
  })

  it('shows the result on screen again after an aborted follow-up', async () => {
    const { sink, shownResults } = createSink()
    const session = startSession({
      sink,
      streamOptions: { model: createAnswerModel('Silent pond', 'Pond\nFrog') },
    })
    await session.run('Write a haiku')

    sink.render = (result, { isFinal }) => {
      shownResults.push({ result, isFinal })
      session.abort()
    }
    await session.run('Shorter')

    expect(shownResults.slice(-2)).toEqual([
      { result: 'Pond\n', isFinal: false },
      { result: 'Silent pond', isFinal: true },
    ])
    expect(session.results.value).toHaveLength(1)
    expect(session.index.value).toBe(0)
  })

  it('holds the prompt in pendingResult until the run ends', async () => {
    const pendingResults: unknown[] = []
    const session = startSession({
      sink: { render: () => void pendingResults.push(session.pendingResult.value) },
      streamOptions: { model: createAnswerModel('Silent pond') },
    })

    await session.run('Write a haiku')

    expect(pendingResults[0]).toEqual({ prompt: 'Write a haiku', isRetry: false })
    expect(session.pendingResult.value).toBeUndefined()
  })
})

describe('retry', () => {
  it('sends the retry prompt as a follow-up', async () => {
    const { sink } = createSink()
    const model = createAnswerModel('Silent pond', 'Still lake')
    const session = startSession({ sink, streamOptions: { model } })
    await session.run('Write a haiku')

    await session.retry()

    expect(conversation(model, 1).at(-1)).toEqual(['user', RETRY_USER_PROMPT])
    expect(session.results.value.at(-1)).toEqual({ prompt: RETRY_USER_PROMPT, isRetry: true })
  })

  it('sends the retry of a follow-up with the skill the first prompt references', async () => {
    const model = createAnswerModel('Silent pond', 'Pond', 'Lake')
    const session = startSession({ sink: createSink().sink, streamOptions: { model } })
    await session.run('Write a haiku @skill://brand-voice')
    await session.run('Shorter')

    await session.retry()

    expect(systemPrompt(model, 2)).toContain('<skill name="Brand Voice">')
  })
})

describe('step', () => {
  it('shows what the sink held before the session for -1', async () => {
    const { sink, shownResults } = createSink()
    const session = startSession({
      sink,
      streamOptions: { model: createAnswerModel('Silent pond') },
    })
    await session.run('Write a haiku')

    await session.step(-1)

    expect(shownResults.at(-1)).toEqual({ result: undefined, isFinal: true })
    expect(session.index.value).toBe(-1)
  })

  it('leaves the results after the one on screen out of the next history', async () => {
    const { sink } = createSink()
    const model = createAnswerModel('Silent pond', 'Pond', 'Frog pond', 'Old frog pond')
    const session = startSession({ sink, streamOptions: { model } })
    await session.run('Write a haiku')
    await session.run('Shorter')

    await session.step(0)
    await session.run('Add a frog')
    await session.run('Make it old')

    expect(conversation(model, 3)).toEqual([
      ['user', 'Write a haiku'],
      ['assistant', 'Silent pond'],
      ['user', 'Add a frog'],
      ['assistant', 'Frog pond'],
      ['user', 'Make it old'],
    ])
  })

  it('leaves the skill of a prompt after the result on screen out of the next run', async () => {
    const model = createAnswerModel('Silent pond', 'Pond', 'Frog pond')
    const session = startSession({ sink: createSink().sink, streamOptions: { model } })
    await session.run('Write a haiku @skill://brand-voice')
    await session.run('Shorter @skill://be-brief')

    await session.step(0)
    await session.run('Add a frog')

    expect(systemPrompt(model, 2)).toContain('<skill name="Brand Voice">')
    expect(systemPrompt(model, 2)).not.toContain('<skill name="Be Brief">')
  })
})

describe('end', () => {
  it.each(['content.publish', 'content.discard'])('ends on %s', async (event) => {
    const { sink } = createSink()
    const model = createAnswerModel('Silent pond')
    const session = startSession({ sink, streamOptions: { model } })

    panel.events.emit(event)

    expect(activeSession.value).toBeUndefined()
    expect(await session.run('Write a haiku')).toBe(false)
    expect(model.doStreamCalls).toHaveLength(0)
  })

  it('ends when the editor leaves the view', async () => {
    startSession({ sink: createSink().sink })

    reactivePanel().view.path = 'pages/about'
    await nextTick()

    expect(activeSession.value).toBeUndefined()
  })

  it('ends when the editor switches the content language', async () => {
    startSession({ sink: createSink().sink })

    reactivePanel().language.code = 'de'
    await nextTick()

    expect(activeSession.value).toBeUndefined()
  })

  it('ends once a change by hand leaves nothing to revise, and stops watching', () => {
    const stopWatching = vi.fn()
    let reportEmptySink!: () => void
    const { sink } = createSink({
      watchManualEdits: (end) => {
        reportEmptySink = end
        return stopWatching
      },
    })
    startSession({ sink })

    reportEmptySink()

    expect(activeSession.value).toBeUndefined()
    expect(stopWatching).toHaveBeenCalledOnce()
  })

  it('ends with the sink left alone when Kirby refuses to save a result', async () => {
    const { sink, shownResults } = createSink()
    const session = startSession({
      sink,
      streamOptions: { model: createAnswerModel('Silent pond', 'Pond') },
    })
    await session.run('Write a haiku')

    sink.render = (result, { isFinal }) => {
      shownResults.push({ result, isFinal })
      return !isFinal
    }
    await session.run('Shorter')

    expect(shownResults.at(-1)).toEqual({ result: 'Pond', isFinal: true })
    expect(activeSession.value).toBeUndefined()
  })

  it('ends the session before it when another one starts', async () => {
    const model = createAnswerModel('Silent pond')
    const firstSession = startSession({ sink: createSink().sink, streamOptions: { model } })
    const secondSession = startSession({ sink: createSink().sink })

    expect(activeSession.value).toBe(secondSession)
    expect(await firstSession.run('Write a haiku')).toBe(false)
  })

  it('stops writing into the sink when the session ends mid-run', async () => {
    const { sink, shownResults } = createSink()
    const session = startSession({
      sink,
      streamOptions: { model: createAnswerModel('Silent\npond') },
    })
    sink.render = (result, { isFinal }) => {
      shownResults.push({ result, isFinal })
      panel.events.emit('content.discard')
    }

    await session.run('Write a haiku')

    expect(shownResults).toEqual([{ result: 'Silent\n', isFinal: false }])
  })

  it('starts no run once the session ends while prepareRun is pending', async () => {
    const { sink, shownResults } = createSink()
    const model = createAnswerModel('Silent pond')
    let finishPreparing!: () => void
    const session = startSession({
      sink,
      streamOptions: { model },
      prepareRun: () => new Promise((resolve) => (finishPreparing = () => resolve({}))),
    })

    const pendingRun = session.run('Write a haiku')
    panel.events.emit('content.discard')
    finishPreparing()

    expect(await pendingRun).toBe(false)
    expect(model.doStreamCalls).toHaveLength(0)
    expect(shownResults).toEqual([])
  })
})

describe('endActiveSession', () => {
  it('keeps a session whose run is in progress', async () => {
    const session = startSession({
      sink: createSink().sink,
      streamOptions: { model: createAnswerModel('Silent pond') },
    })
    const pendingRun = session.run('Write a haiku')

    expect(endActiveSession()).toBe(false)
    expect(panel.notification.info).toHaveBeenCalledOnce()
    expect(await pendingRun).toBe(true)
  })
})
