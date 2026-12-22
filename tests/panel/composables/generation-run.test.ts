import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { createOpenAI } from '@ai-sdk/openai'
import { AISDKError, Output, simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  runStructuredGeneration,
  runTextGeneration,
} from '../../../src/panel/composables/generation-run'
import { useLogger } from '../../../src/panel/composables/logger'
import { FOLLOW_UP_SYSTEM_PROMPT, PROXY_ERROR_MARKER } from '../../../src/panel/constants'
import { watchForProxyError } from '../../../src/panel/utils/proxy'
import { createTextModel } from '../helpers/mock-model'

const pluginContext = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
}))

const panel = {
  isLoading: false,
  api: { endpoint: '/api', csrf: 'csrf' },
  view: { title: 'Test Page' },
  language: { code: null, name: null },
  t: (key: string) => key,
  notification: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  const { createGlobalState } = await importOriginal<typeof import('kirbyuse')>()
  return {
    ...baseKirbyuseMock(),
    createGlobalState,
    usePanel: () => panel,
    useContent: () => ({
      currentContent: { value: {} },
    }),
  }
})

// Load the real AI SDK so runs stream through the same code path as production.
vi.mock('../../../src/panel/utils/ai', () => ({
  loadAIModule: async () => ({ ...(await import('ai')), createOpenAI }),
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: () => Promise.resolve(pluginContext),
}))

function createFailingModel(error: unknown, deltas: string[] = []) {
  const chunks: LanguageModelV4StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: '1' },
    ...deltas.map((delta): LanguageModelV4StreamPart => ({
      type: 'text-delta',
      id: '1',
      delta,
    })),
    { type: 'error', error },
  ]

  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({ chunks }),
    }),
  })
}

const keydownListeners = new Set<(event: { key: string }) => void>()

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  panel.isLoading = false
  pluginContext.config = {}

  keydownListeners.clear()
  vi.stubGlobal('document', {
    addEventListener: (type: string, handler: never) => {
      if (type === 'keydown') keydownListeners.add(handler)
    },
    removeEventListener: (type: string, handler: never) => {
      if (type === 'keydown') keydownListeners.delete(handler)
    },
  })
})

describe('runTextGeneration', () => {
  it('streams every delta into the sink and reports success once', async () => {
    const writtenDeltas: string[] = []
    let isLoadingDuringStream: boolean | undefined

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write a haiku',
        model: createTextModel(['Silent', ' pond']),
      },
      sink: {
        write: (delta) => {
          isLoadingDuringStream ??= panel.isLoading
          writtenDeltas.push(delta)
        },
      },
    })

    expect(run).toBeDefined()
    await run!.done

    expect(writtenDeltas.join('')).toBe('Silent pond')
    expect(isLoadingDuringStream).toBe(true)
    expect(panel.isLoading).toBe(false)
    expect(panel.notification.success).toHaveBeenCalledOnce()
    expect(panel.notification.error).not.toHaveBeenCalled()
  })

  it('resolves the editor prompt and sends the selection as is', async () => {
    const model = createTextModel(['Done'])

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Improve {title}',
        selection: 'Keep {title}',
        responseFormat: 'text',
        model,
      },
      sink: { write: () => {} },
    })
    await run!.done

    expect(model.doStreamCalls[0]?.prompt.at(-1)).toEqual({
      role: 'user',
      content: [
        {
          type: 'text',
          text: '<response_format>text</response_format>\n\n<selection>\nKeep {title}\n</selection>\n\nImprove Test Page',
        },
      ],
      providerOptions: undefined,
    })
  })

  it('falls back to the global system prompt and log level', async () => {
    vi.stubEnv('DEV', false)
    pluginContext.config = { systemPrompt: 'Be brief.', logLevel: 'debug' }
    const model = createTextModel(['Done'])

    const run = runTextGeneration({
      streamOptions: { userPrompt: 'Write', model },
      sink: { write: () => {} },
    })
    await run!.done

    expect(useLogger().info).toHaveBeenCalledWith('System prompt:', 'Be brief.')
  })

  it('prefers the systemPrompt of the run over the global one', async () => {
    pluginContext.config = { systemPrompt: 'Be brief.' }
    const model = createTextModel(['Done'])

    const run = runTextGeneration({
      streamOptions: { userPrompt: 'Write', systemPrompt: 'Write in German.', model },
      sink: { write: () => {} },
    })
    await run!.done

    expect(model.doStreamCalls[0]!.prompt[0]!.content).toBe('Write in German.')
  })

  it('resolves done with the resolved editor prompt, its files, and the answer as conversation messages', async () => {
    const files = [new File(['%PDF'], 'brief.pdf', { type: 'application/pdf' })]
    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Improve {title}',
        files,
        model: createTextModel(['Silent', ' pond']),
      },
      sink: { write: () => {} },
    })

    expect(await run!.done).toEqual([
      { role: 'user', content: 'Improve Test Page', files, skillIds: [] },
      { role: 'assistant', content: 'Silent pond' },
    ])
  })

  it('adds the follow-up instructions to the system prompt with a history', async () => {
    pluginContext.config = { systemPrompt: 'Be brief.' }
    const model = createTextModel(['Pond'])

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Shorter',
        history: [
          { role: 'user', content: 'Write a haiku' },
          { role: 'assistant', content: 'Silent pond' },
        ],
        model,
      },
      sink: { write: () => {} },
    })
    await run!.done

    expect(model.doStreamCalls[0]!.prompt[0]!.content).toBe(
      `Be brief.\n\n${FOLLOW_UP_SYSTEM_PROMPT}`,
    )
  })

  it('stops writing and suppresses all notifications when aborted mid-stream', async () => {
    const writtenDeltas: string[] = []

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createTextModel(['First line\n', 'Second line\n']),
      },
      sink: {
        write: (delta) => {
          writtenDeltas.push(delta)
          run!.abort()
        },
      },
    })

    expect(await run!.done).toBeUndefined()
    expect(writtenDeltas).toEqual(['First line\n'])
    expect(panel.notification.success).not.toHaveBeenCalled()
    expect(panel.notification.error).not.toHaveBeenCalled()
    expect(panel.isLoading).toBe(false)
  })

  it('surfaces stream failures as an error notification and clears the loading state', async () => {
    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createFailingModel(
          new AISDKError({
            name: 'TestUpstreamError',
            message: 'Upstream exploded',
          }),
        ),
      },
      sink: { write: () => {} },
    })

    await run!.done

    expect(panel.notification.error).toHaveBeenCalledWith('Upstream exploded')
    expect(panel.notification.success).not.toHaveBeenCalled()
    expect(panel.isLoading).toBe(false)
  })

  it('falls back to the generic error notification when the stream fails with a TypeError', async () => {
    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        // A browser rejects a dead `fetch` with a `TypeError` carrying no
        // `cause`, which the SDK passes through without wrapping.
        model: createFailingModel(new TypeError('Failed to fetch')),
      },
      sink: { write: () => {} },
    })

    await run!.done

    expect(panel.notification.error).toHaveBeenCalledWith(
      'johannschopplich.copilot.notification.error',
    )
    expect(panel.notification.success).not.toHaveBeenCalled()
  })

  it('surfaces a stream failure that arrives after the first deltas', async () => {
    const writtenDeltas: string[] = []
    const persistFinal = vi.fn()

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createFailingModel(
          new AISDKError({
            name: 'TestUpstreamError',
            message: 'Upstream exploded',
          }),
          ['First line\n'],
        ),
      },
      sink: {
        write: (delta) => {
          writtenDeltas.push(delta)
        },
        persistFinal,
      },
    })

    await run!.done

    expect(writtenDeltas).toEqual(['First line\n'])
    expect(persistFinal).not.toHaveBeenCalled()
    expect(panel.notification.error).toHaveBeenCalledWith('Upstream exploded')
    expect(panel.notification.success).not.toHaveBeenCalled()
  })

  it('surfaces the proxy message when the upstream request dies mid-stream', async () => {
    const body = [
      'data: {"id":"1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}\n\n',
      `: ${PROXY_ERROR_MARKER} Upstream request failed: Operation too slow\n\n`,
    ].join('')
    const proxyFetch = async () =>
      new Response(new Response(body).body!.pipeThrough(watchForProxyError()), {
        headers: { 'content-type': 'text/event-stream' },
      })

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createOpenAI({ apiKey: 'test', fetch: proxyFetch }).chat('m'),
      },
      sink: { write: () => {} },
    })

    await run!.done

    expect(panel.notification.error).toHaveBeenCalledWith(
      'Upstream request failed: Operation too slow',
    )
  })

  it('reports a 504 HTML page of the web server without requesting the generation again', async () => {
    pluginContext.config = {
      provider: 'openai',
      providers: { openai: { model: 'test', hasApiKey: true } },
    }
    const fetchProxy = vi.fn(
      async () =>
        new Response('<html>504 Gateway Time-out</html>', {
          status: 504,
          statusText: 'Gateway Time-out',
          headers: { 'content-type': 'text/html' },
        }),
    )
    vi.stubGlobal('fetch', fetchProxy)

    const run = runTextGeneration({
      streamOptions: { userPrompt: 'Write' },
      sink: { write: () => {} },
    })

    await run!.done

    expect(fetchProxy).toHaveBeenCalledTimes(1)
    expect(panel.notification.error).toHaveBeenCalledWith(
      'The web server stopped waiting for the AI model (504 Gateway Time-out). Raise its timeout for PHP requests, such as "fastcgi_read_timeout" in nginx.',
    )
  })

  it('reports a failure of the proxy with its message, without requesting the generation again', async () => {
    pluginContext.config = {
      provider: 'openai',
      providers: { openai: { model: 'test', hasApiKey: true } },
    }
    const fetchProxy = vi.fn(
      async () =>
        new Response(
          '{"status":"error","message":"Upstream request failed: Operation too slow","code":502}',
          { status: 502, headers: { 'content-type': 'application/json; charset=UTF-8' } },
        ),
    )
    vi.stubGlobal('fetch', fetchProxy)

    const run = runTextGeneration({
      streamOptions: { userPrompt: 'Write' },
      sink: { write: () => {} },
    })

    await run!.done

    expect(fetchProxy).toHaveBeenCalledTimes(1)
    expect(panel.notification.error).toHaveBeenCalledWith(
      'Upstream request failed: Operation too slow',
    )
  })

  it('sends the request to the proxy without an Authorization header', async () => {
    pluginContext.config = {
      provider: 'openai',
      providers: { openai: { model: 'test', hasApiKey: true } },
    }
    const fetchProxy = vi.fn(
      async (_url: string, _init: RequestInit) => new Response('{}', { status: 400 }),
    )
    vi.stubGlobal('fetch', fetchProxy)

    const run = runTextGeneration({
      streamOptions: { userPrompt: 'Write' },
      sink: { write: () => {} },
    })

    await run!.done

    const headers = new Headers(fetchProxy.mock.calls[0]![1].headers)
    expect(headers.get('x-proxy-target')).toBe('https://api.openai.com/v1/responses')
    expect(headers.has('authorization')).toBe(false)
  })

  it('notifies about an empty result instead of saving blank text', async () => {
    const persistFinal = vi.fn()

    const run = runTextGeneration({
      streamOptions: { userPrompt: 'Write', model: createTextModel([' ', '\n']) },
      sink: { write: () => {}, persistFinal },
    })

    expect(await run!.done).toBeUndefined()
    expect(persistFinal).not.toHaveBeenCalled()
    expect(panel.notification.info).toHaveBeenCalledWith(
      'johannschopplich.copilot.notification.empty',
    )
    expect(panel.notification.success).not.toHaveBeenCalled()
  })

  it('persists the result once after streaming when the sink provides persistFinal', async () => {
    const events: string[] = []

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createTextModel(['First line\n', 'Second line\n']),
      },
      sink: {
        write: () => {
          events.push('write')
        },
        persistFinal: () => {
          events.push('persist')
        },
      },
    })

    await run!.done

    expect(events).toEqual(['write', 'write', 'persist'])
    expect(panel.notification.success).toHaveBeenCalledOnce()
  })

  it('skips the success notification when persistFinal resolves false', async () => {
    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createTextModel(['Hello']),
      },
      sink: {
        write: () => {},
        persistFinal: async () => false,
      },
    })

    await run!.done

    expect(panel.notification.success).not.toHaveBeenCalled()
    expect(panel.notification.error).not.toHaveBeenCalled()
  })

  it('skips persistFinal when aborted during the last write', async () => {
    const persistFinal = vi.fn()

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createTextModel(['Only line\n']),
      },
      sink: {
        // Aborting inside the last write simulates a cancellation that lands
        // between the final chunk and the persisting write.
        write: () => run!.abort(),
        persistFinal,
      },
    })

    await run!.done

    expect(persistFinal).not.toHaveBeenCalled()
    expect(panel.notification.success).not.toHaveBeenCalled()
  })

  it('aborts on Escape and detaches the keydown listener afterwards', async () => {
    const writtenDeltas: string[] = []

    const run = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createTextModel(['First line\n', 'Second line\n']),
      },
      sink: {
        write: (delta) => {
          writtenDeltas.push(delta)
          for (const listener of keydownListeners) listener({ key: 'Escape' })
        },
      },
    })

    await run!.done

    expect(writtenDeltas).toEqual(['First line\n'])
    expect(panel.notification.success).not.toHaveBeenCalled()
    expect(keydownListeners.size).toBe(0)
  })
})

describe('concurrent generation runs', () => {
  it('declines a second run with a notification while one is active and accepts runs again afterwards', async () => {
    const rejectedSinkWrite = vi.fn()
    let rejectedRun: unknown = 'unset'

    const activeRun = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write',
        model: createTextModel(['Only line\n']),
      },
      sink: {
        write: () => {
          rejectedRun = runTextGeneration({
            streamOptions: {
              userPrompt: 'Write again',
              model: createTextModel(['Never streamed\n']),
            },
            sink: { write: rejectedSinkWrite },
          })
        },
      },
    })

    await activeRun!.done

    expect(rejectedRun).toBeUndefined()
    expect(rejectedSinkWrite).not.toHaveBeenCalled()
    expect(panel.notification.info).toHaveBeenCalledWith(
      'johannschopplich.copilot.notification.running',
    )
    expect(panel.notification.success).toHaveBeenCalledOnce()

    const followUpRun = runTextGeneration({
      streamOptions: {
        userPrompt: 'Write later',
        model: createTextModel(['Accepted\n']),
      },
      sink: { write: () => {} },
    })

    expect(followUpRun).toBeDefined()
    await followUpRun!.done
  })
})

describe('runStructuredGeneration', () => {
  it('streams partial objects into the sink and persists the validated result once', async () => {
    const writtenPartials: unknown[] = []
    const persistedResults: unknown[] = []

    const run = runStructuredGeneration({
      streamOptions: {
        userPrompt: 'Fill the fields',
        model: createTextModel(['{"title":', '"Quiet', ' garden"}']),
        output: Output.object({ schema: z.object({ title: z.string() }) }),
      },
      sink: {
        writePartial: (partial) => {
          writtenPartials.push(partial)
        },
        persistFinal: (final) => {
          persistedResults.push(final)
        },
      },
    })

    expect(run).toBeDefined()
    expect(await run!.done).toEqual([
      { role: 'user', content: 'Fill the fields', skillIds: [] },
      { role: 'assistant', content: '{"title":"Quiet garden"}' },
    ])

    expect(writtenPartials.length).toBeGreaterThan(0)
    expect(writtenPartials.at(-1)).toEqual({ title: 'Quiet garden' })
    expect(persistedResults).toEqual([{ title: 'Quiet garden' }])
    expect(panel.notification.success).toHaveBeenCalledOnce()
    expect(panel.notification.error).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'empty strings', answer: '{"title":"","tags":[],"meta":{"description":" "}}' },
    { label: 'a null value', answer: '{"title":null}' },
  ])('notifies about an empty result instead of saving an output of $label', async ({ answer }) => {
    const persistFinal = vi.fn()

    const run = runStructuredGeneration({
      streamOptions: {
        userPrompt: 'Fill the fields',
        model: createTextModel([answer]),
        output: Output.object({
          schema: z.object({
            title: z.string().nullable(),
            tags: z.array(z.string()).optional(),
            meta: z.object({ description: z.string() }).optional(),
          }),
        }),
      },
      sink: { writePartial: () => {}, persistFinal },
    })

    expect(await run!.done).toBeUndefined()
    expect(persistFinal).not.toHaveBeenCalled()
    expect(panel.notification.info).toHaveBeenCalledWith(
      'johannschopplich.copilot.notification.empty',
    )
    expect(panel.notification.success).not.toHaveBeenCalled()
  })

  it('saves an output that holds only 0 and false', async () => {
    const persistFinal = vi.fn()

    const run = runStructuredGeneration({
      streamOptions: {
        userPrompt: 'Fill the fields',
        model: createTextModel(['{"rating":0,"featured":false}']),
        output: Output.object({ schema: z.object({ rating: z.number(), featured: z.boolean() }) }),
      },
      sink: { writePartial: () => {}, persistFinal },
    })

    await run!.done

    expect(persistFinal).toHaveBeenCalledOnce()
    expect(panel.notification.success).toHaveBeenCalledOnce()
  })

  it('resolves done with the answer as generated when persistFinal adds an ID to it', async () => {
    const run = runStructuredGeneration({
      streamOptions: {
        userPrompt: 'Fill the fields',
        model: createTextModel(['{"title":"Hello"}']),
        output: Output.object({ schema: z.object({ title: z.string() }) }),
      },
      sink: {
        writePartial: () => {},
        persistFinal: (final) => {
          Object.assign(final as object, { id: 'generated-id' })
        },
      },
    })

    expect((await run!.done)?.at(-1)).toEqual({ role: 'assistant', content: '{"title":"Hello"}' })
  })

  it('skips persistFinal and stays silent when aborted mid-stream', async () => {
    const persistFinal = vi.fn()

    const run = runStructuredGeneration({
      streamOptions: {
        userPrompt: 'Fill the fields',
        model: createTextModel(['{"title":', '"Quiet', ' garden"}']),
        output: Output.object({ schema: z.object({ title: z.string() }) }),
      },
      sink: {
        // Aborting before `output` settles also exercises the unhandled
        // rejection guard; Vitest fails the test if the rejection leaks.
        writePartial: () => run!.abort(),
        persistFinal,
      },
    })

    await run!.done

    expect(persistFinal).not.toHaveBeenCalled()
    expect(panel.notification.success).not.toHaveBeenCalled()
    expect(panel.notification.error).not.toHaveBeenCalled()
    expect(panel.isLoading).toBe(false)
  })

  it('surfaces stream failures without persisting the partial result', async () => {
    const persistFinal = vi.fn()

    const run = runStructuredGeneration({
      streamOptions: {
        userPrompt: 'Fill the fields',
        model: createFailingModel(
          new AISDKError({
            name: 'TestUpstreamError',
            message: 'Upstream exploded',
          }),
        ),
        output: Output.object({ schema: z.object({ title: z.string() }) }),
      },
      sink: { writePartial: () => {}, persistFinal },
    })

    await run!.done

    expect(persistFinal).not.toHaveBeenCalled()
    expect(panel.notification.error).toHaveBeenCalledWith('Upstream exploded')
    expect(panel.notification.success).not.toHaveBeenCalled()
  })
})
