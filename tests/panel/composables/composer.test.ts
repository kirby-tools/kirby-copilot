// @vitest-environment happy-dom
import type { SessionSink } from '../../../src/panel/composables'
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import {
  activeSession,
  closeComposer,
  composerDraft,
  composerRequest,
  openComposer,
  startSession,
  submitComposer,
} from '../../../src/panel/composables'

const panel = vi.hoisted(() => ({
  isLoading: false,
  view: { title: 'Home', path: 'pages/home' },
  language: { code: null, name: null },
  t: (key: string) => key,
  notification: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  events: { on: vi.fn(), off: vi.fn() },
}))

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...(await importOriginal<typeof import('kirbyuse')>()),
    ...baseKirbyuseMock(),
    usePanel: () => panel,
    useContent: () => ({ currentContent: { value: {} } }),
  }
})

const sink: SessionSink = { render: () => {} }

afterEach(() => {
  vi.clearAllMocks()
  closeComposer()
  composerDraft.prompt.value = ''
  composerDraft.files.value = []
})

it('closeComposer ends the session of the composer', () => {
  openComposer({ session: startSession({ sink }) })

  closeComposer()

  expect(activeSession.value).toBeUndefined()
})

it('closes the composer once its session ends', () => {
  const session = startSession({ sink })
  openComposer({ session })

  session.end()

  expect(composerRequest.value).toBeUndefined()
})

it('openComposer drops the untouched userPrompt of the request before', () => {
  const { prompt } = composerDraft

  openComposer({ userPrompt: 'Summarize the page' })
  openComposer({})

  expect(prompt.value).toBe('')
})

it('openComposer keeps a userPrompt the editor changed as the draft', () => {
  const { prompt } = composerDraft

  openComposer({ userPrompt: 'Summarize the page' })
  prompt.value = 'Summarize the page in two sentences'
  openComposer({})

  expect(prompt.value).toBe('Summarize the page in two sentences')
})

it('openComposer keeps an edit of the userPrompt its request brings again', () => {
  const { prompt } = composerDraft

  openComposer({ userPrompt: 'Summarize the page' })
  prompt.value = 'Summarize the page in two sentences'
  closeComposer()
  openComposer({ userPrompt: 'Summarize the page' })

  expect(prompt.value).toBe('Summarize the page in two sentences')
})

it('openComposer keeps an edit of the userPrompt across a request without one', () => {
  const { prompt } = composerDraft

  openComposer({ userPrompt: 'Summarize the page' })
  prompt.value = 'Summarize the page in two sentences'
  openComposer({})
  openComposer({ userPrompt: 'Summarize the page' })

  expect(prompt.value).toBe('Summarize the page in two sentences')
})

it('openComposer keeps the files of the userPrompt its request brings again', () => {
  const { prompt, files } = composerDraft
  const file = new File(['Silent pond'], 'haiku.txt')

  openComposer({ userPrompt: 'Summarize the page' })
  files.value = [file]
  closeComposer()
  openComposer({ userPrompt: 'Summarize the page' })

  expect(prompt.value).toBe('Summarize the page')
  expect(files.value).toEqual([file])
})

it('openComposer keeps the files of a userPrompt across a request without one', () => {
  const { files } = composerDraft
  const file = new File(['Silent pond'], 'haiku.txt')

  openComposer({ userPrompt: 'Summarize the page' })
  files.value = [file]
  openComposer({})
  openComposer({ userPrompt: 'Summarize the page' })

  expect(files.value).toEqual([file])
})

it('openComposer replaces an unsent follow-up with the userPrompt of its first prompt', async () => {
  const { prompt } = composerDraft
  const request = {
    userPrompt: 'Summarize the page',
    onFirstPrompt: () => ({ ...startSession({ sink }), run: async () => true }),
  }

  openComposer(request)
  await submitComposer()
  prompt.value = 'Shorter'
  closeComposer()
  openComposer(request)

  expect(prompt.value).toBe('Summarize the page')
})

it('openComposer keeps an edit of the userPrompt whose run left no result', async () => {
  const { prompt } = composerDraft
  const request = {
    userPrompt: 'Summarize the page',
    onFirstPrompt: () => startSession({ sink, prepareRun: () => false }),
  }

  openComposer(request)
  prompt.value = 'Summarize the page in two sentences'
  await submitComposer()
  closeComposer()
  openComposer(request)

  expect(prompt.value).toBe('Summarize the page in two sentences')
})

it('submitComposer restores the prompt of a run that left no result', async () => {
  const { prompt } = composerDraft
  let promptDuringRun: string | undefined
  openComposer({
    onFirstPrompt: () =>
      startSession({
        sink,
        prepareRun: () => {
          promptDuringRun = prompt.value
          return false
        },
      }),
  })
  prompt.value = 'Write a haiku'

  await submitComposer()

  expect(promptDuringRun).toBe('')
  expect(prompt.value).toBe('Write a haiku')
})

it('submitComposer refuses a draft without a selected field', async () => {
  const onFirstPrompt = vi.fn()
  openComposer({ fieldSelection: { fields: [], names: ref([]) }, onFirstPrompt })
  composerDraft.prompt.value = 'Write a haiku'

  await submitComposer()

  expect(onFirstPrompt).not.toHaveBeenCalled()
  expect(panel.notification.info).toHaveBeenCalledWith('johannschopplich.copilot.selectFields')
})
