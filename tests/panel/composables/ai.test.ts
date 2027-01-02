import type { PluginConfig } from '../../../src/panel/types'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resolveEditorPrompt,
  resolveLanguageModel,
  useStreamText,
} from '../../../src/panel/composables/ai'
import { toApiKeyStorageKey } from '../../../src/panel/playground'
import { CopilotError } from '../../../src/panel/utils/error'

const mockPagesGet = vi.fn()
const defaultContent = { title: 'Test Page', body: 'Content' }
let mockCurrentContent: Record<string, unknown> = defaultContent
const singleLanguage: { code: string | null; name: string | null } = { code: null, name: null }
let mockLanguage = singleLanguage

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  const { createGlobalState } = await importOriginal<typeof import('kirbyuse')>()
  return {
    ...baseKirbyuseMock(),
    createGlobalState,
    usePanel: () => ({
      api: {
        endpoint: '/api',
        csrf: 'test-csrf',
        pages: {
          get: mockPagesGet,
          id: (id: string) => id.replaceAll('/', '+'),
        },
      },
      view: { title: 'Test Page | Preview' },
      language: mockLanguage,
      languages: [
        { code: 'de', name: 'Deutsch', locale: { 1: 'en_US.utf-8', 6: 'de_CH.utf-8' } },
        { code: 'fr', name: 'Français', locale: { 6: 'fr' } },
      ],
    }),
    useContent: () => ({
      currentContent: { value: mockCurrentContent },
    }),
  }
})

vi.mock('utilful/image', () => ({
  toReducedBlob: (file: File) => Promise.resolve(file),
}))

const mockStreamText = vi.fn()
const mockSmoothStream = vi.fn((_options: { chunking: unknown }) => vi.fn())
const mockOutputObject = vi.fn()

const createMockProvider = () => ({
  languageModel: () =>
    new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({ chunks: [] }),
      }),
    }),
  chat: () =>
    new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({ chunks: [] }),
      }),
    }),
})

const mockCreateOpenAI = vi.fn(createMockProvider)
const mockCreateAnthropic = vi.fn(createMockProvider)
const mockCreateGoogle = vi.fn(createMockProvider)
const mockCreateMistral = vi.fn(createMockProvider)

vi.mock('../../../src/panel/utils/ai', () => ({
  loadAIModule: () =>
    Promise.resolve({
      streamText: mockStreamText,
      smoothStream: mockSmoothStream,
      Output: { object: mockOutputObject },
      AISDKError: { isInstance: () => false },
      createOpenAI: mockCreateOpenAI,
      createAnthropic: mockCreateAnthropic,
      createGoogle: mockCreateGoogle,
      createMistral: mockCreateMistral,
      wrapLanguageModel: ({ model, middleware }: { model: object; middleware: unknown }) => ({
        ...model,
        middleware,
      }),
    }),
}))

const mockUsePluginContext = vi.fn()

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: () => mockUsePluginContext(),
}))

type PluginConfigSubset = Pick<
  PluginConfig,
  'provider' | 'providers' | 'reasoningEffort' | 'skills'
>

function createPluginConfig(
  overrides?: Partial<PluginConfigSubset>,
): Promise<{ config: PluginConfigSubset }> {
  return Promise.resolve({
    config: {
      provider: overrides?.provider ?? 'openai',
      reasoningEffort: overrides?.reasoningEffort,
      skills: overrides?.skills,
      providers: {
        openai: { model: 'gpt-5.4-nano', hasApiKey: true },
        ...overrides?.providers,
      },
    },
  })
}

const mockLogger = { info: vi.fn(), error: vi.fn(), warn: vi.fn() }

vi.mock('../../../src/panel/composables/logger', () => ({
  useLogger: () => mockLogger,
}))

beforeEach(() => {
  vi.clearAllMocks()
  mockCurrentContent = defaultContent
  mockUsePluginContext.mockReturnValue(createPluginConfig())
})

describe('useStreamText', () => {
  describe('prompt', () => {
    it('passes systemPrompt as instructions and userPrompt as prompt', async () => {
      mockStreamText.mockReturnValue({ textStream: null })

      await useStreamText({
        userPrompt: 'Hello',
        systemPrompt: 'Be helpful',
      })

      expect(mockStreamText).toHaveBeenCalledWith(
        expect.objectContaining({
          instructions: 'Be helpful',
          prompt: 'Hello',
        }),
      )
    })

    it('sends userPrompt as is, even with a responseFormat', async () => {
      mockStreamText.mockReturnValue({ textStream: null })

      await useStreamText({
        userPrompt: 'Summarize {title} @page://about @skill://brand-voice',
        responseFormat: 'markdown',
      })

      expect(mockStreamText).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: 'Summarize {title} @page://about @skill://brand-voice',
        }),
      )
    })
  })

  describe('explicit model override', () => {
    it('uses injected providerOptions when model is injected', async () => {
      mockStreamText.mockReturnValue({ textStream: null })
      const customOptions = { openai: { reasoningEffort: 'high' } }

      await useStreamText({
        userPrompt: 'Test',
        model: createMockModel(),
        providerOptions: customOptions,
      })

      expect(mockStreamText).toHaveBeenCalledWith(
        expect.objectContaining({ providerOptions: customOptions }),
      )
    })
  })

  describe('structured output mode', () => {
    it('builds output from a plain outputSchema', async () => {
      mockStreamText.mockReturnValue({ textStream: null })
      const schema = { type: 'object' }
      const builtOutput = { responseFormat: 'json' }
      mockOutputObject.mockReturnValue(builtOutput)

      await useStreamText({
        userPrompt: 'Test',
        outputSchema: schema as never,
      })

      expect(mockOutputObject).toHaveBeenCalledWith({ schema })
      expect(mockSmoothStream).not.toHaveBeenCalled()
      expect(mockStreamText).toHaveBeenCalledWith(expect.objectContaining({ output: builtOutput }))
    })
  })

  describe('file attachments', () => {
    it('includes image attachments in messages array', async () => {
      mockStreamText.mockReturnValue({ textStream: null })
      const imageFile = new File(['test'], 'test.png', { type: 'image/png' })

      await useStreamText({
        userPrompt: 'Describe this',
        files: [imageFile],
      })

      expect(mockStreamText).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: expect.arrayContaining([
            expect.objectContaining({
              role: 'user',
              content: expect.arrayContaining([
                expect.objectContaining({ type: 'text' }),
                expect.objectContaining({ type: 'file', mediaType: 'image' }),
              ]),
            }),
          ]),
        }),
      )
    })

    it('sends a PDF as application/pdf', async () => {
      mockStreamText.mockReturnValue({ textStream: null })
      const pdfFile = new File(['pdf'], 'doc.pdf', { type: 'application/pdf' })

      await useStreamText({ userPrompt: 'Summarize this', files: [pdfFile] })

      const streamTextOptions = mockStreamText.mock.calls[0]?.[0]
      expect(streamTextOptions?.messages[0].content).toEqual([
        { type: 'text', text: 'Summarize this' },
        {
          type: 'file',
          mediaType: 'application/pdf',
          data: new Uint8Array([0x70, 0x64, 0x66]),
        },
      ])
    })

    it('leaves a text/plain file out of the request', async () => {
      mockStreamText.mockReturnValue({ textStream: null })
      const textFile = new File(['text'], 'notes.txt', { type: 'text/plain' })

      await useStreamText({ userPrompt: 'Summarize this', files: [textFile] })

      const streamTextOptions = mockStreamText.mock.calls[0]?.[0]
      expect(streamTextOptions?.prompt).toBe('Summarize this')
      expect(streamTextOptions?.messages).toBeUndefined()
    })
  })

  describe('history', () => {
    it('sends the history ahead of userPrompt, each file with the message it came with', async () => {
      mockStreamText.mockReturnValue({ textStream: null })
      const pdfFile = new File(['pdf'], 'doc.pdf', { type: 'application/pdf' })

      await useStreamText({
        userPrompt: 'Shorter',
        history: [
          { role: 'user', content: 'Summarize this', files: [pdfFile] },
          { role: 'assistant', content: 'A summary.' },
        ],
      })

      const streamTextOptions = mockStreamText.mock.calls[0]?.[0]
      expect(streamTextOptions?.prompt).toBeUndefined()
      expect(streamTextOptions?.messages).toEqual([
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Summarize this' },
            {
              type: 'file',
              mediaType: 'application/pdf',
              data: new Uint8Array([0x70, 0x64, 0x66]),
            },
          ],
        },
        { role: 'assistant', content: 'A summary.' },
        { role: 'user', content: [{ type: 'text', text: 'Shorter' }] },
      ])
    })
  })

  describe('abort', () => {
    it('forwards abortSignal', async () => {
      mockStreamText.mockReturnValue({ textStream: null })
      const controller = new AbortController()

      await useStreamText({
        userPrompt: 'Test',
        abortSignal: controller.signal,
      })

      expect(mockStreamText).toHaveBeenCalledWith(
        expect.objectContaining({ abortSignal: controller.signal }),
      )
    })
  })
})

describe('resolveLanguageModel', () => {
  describe('model selection', () => {
    it.each([
      {
        name: 'prefixes the defaultCompletionModel with the provider prefix of model',
        openai: { model: 'openai/gpt-5.4', hasApiKey: true },
        expected: 'openai/gpt-6-luna',
      },
      {
        name: 'prefers completionModel over the provider prefix of model',
        openai: {
          model: 'openai/gpt-5.4',
          completionModel: 'google-ai-studio/gemini-3.5-flash',
          hasApiKey: true,
        },
        expected: 'google-ai-studio/gemini-3.5-flash',
      },
    ])('$name', async ({ openai, expected }) => {
      let resolvedModelId: string | undefined
      mockCreateOpenAI.mockReturnValue({
        languageModel: (...args: unknown[]) => {
          resolvedModelId = args[0] as string
          return createMockModel()
        },
        chat: () => createMockModel(),
      })

      if (openai) {
        mockUsePluginContext.mockReturnValue(createPluginConfig({ providers: { openai } }))
      }

      await resolveLanguageModel({ isInlineSuggestion: true })

      expect(resolvedModelId).toBe(expected)
    })

    it("throws CopilotError for a model with another provider's prefix and no completionModel", async () => {
      mockUsePluginContext.mockReturnValue(
        createPluginConfig({
          providers: {
            openai: {
              model: 'google-ai-studio/gemini-2.5-flash',
              hasApiKey: true,
              api: 'chat',
            },
          },
        }),
      )

      const error = await resolveLanguageModel({
        isInlineSuggestion: true,
      }).catch((e) => e)

      expect(error).toBeInstanceOf(CopilotError)
      expect(error.message).toMatch(/completionModel/)
    })
  })

  describe('playground', () => {
    beforeEach(() => {
      vi.stubGlobal('__PLAYGROUND__', true)
      vi.stubGlobal('window', { location: { hostname: 'play.example.com' } })
      const apiKeys = new Map([
        [toApiKeyStorageKey('google'), 'google-key'],
        [toApiKeyStorageKey('anthropic'), 'anthropic-key'],
      ])
      vi.stubGlobal('sessionStorage', { getItem: (key: string) => apiKeys.get(key) ?? null })
      mockUsePluginContext.mockReturnValue(
        createPluginConfig({
          provider: 'google',
          providers: { anthropic: { model: 'claude-sonnet-5-6' } },
        }),
      )
      mockCurrentContent = { modelprovider: 'anthropic' }
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it.each([
      { name: 'a generation run', isInlineSuggestion: false },
      { name: 'an inline suggestion', isInlineSuggestion: true },
    ])(
      'sends $name to the picked provider with its own API key',
      async ({ isInlineSuggestion }) => {
        await resolveLanguageModel({ isInlineSuggestion })

        expect(mockCreateAnthropic).toHaveBeenCalledWith(
          expect.objectContaining({ apiKey: 'anthropic-key' }),
        )
      },
    )
  })

  describe('reasoning and provider options', () => {
    it('returns the configured reasoningEffort as reasoning without providerOptions', async () => {
      mockUsePluginContext.mockReturnValue(
        createPluginConfig({
          provider: 'anthropic',
          reasoningEffort: 'high',
          providers: {
            anthropic: {
              model: 'claude-sonnet-5',
              hasApiKey: true,
            },
          },
        }),
      )

      const { reasoning, providerOptions } = await resolveLanguageModel()

      expect(reasoning).toBe('high')
      expect(providerOptions).toBeUndefined()
    })

    it('defaults reasoning to medium, and to none for an inline suggestion', async () => {
      const { reasoning } = await resolveLanguageModel()
      const { reasoning: inlineSuggestionReasoning } = await resolveLanguageModel({
        isInlineSuggestion: true,
      })

      expect(reasoning).toBe('medium')
      expect(inlineSuggestionReasoning).toBe('none')
    })

    it('defaults mistral to strictJsonSchema, which providers.mistral.options overrides', async () => {
      const mistralConfig = (options?: Record<string, unknown>) =>
        createPluginConfig({
          provider: 'mistral',
          providers: { mistral: { model: 'mistral-small-latest', hasApiKey: true, options } },
        })

      mockUsePluginContext.mockReturnValue(mistralConfig())
      const { providerOptions } = await resolveLanguageModel()
      mockUsePluginContext.mockReturnValue(mistralConfig({ strictJsonSchema: false }))
      const { providerOptions: configuredProviderOptions } = await resolveLanguageModel()

      expect(providerOptions?.mistral).toEqual({ strictJsonSchema: true })
      expect(configuredProviderOptions?.mistral).toEqual({ strictJsonSchema: false })
    })

    it('returns providers.openai.options as providerOptions.openai', async () => {
      mockUsePluginContext.mockReturnValue(
        createPluginConfig({
          providers: {
            openai: {
              model: 'gpt-5',
              hasApiKey: true,
              options: { parallelToolCalls: false },
            },
          },
        }),
      )

      const { providerOptions } = await resolveLanguageModel()

      expect(providerOptions?.openai).toEqual({ parallelToolCalls: false })
    })
  })
})

describe('resolveEditorPrompt', () => {
  beforeEach(() => {
    mockPagesGet.mockReset()
  })

  describe('placeholders', () => {
    it('resolves {Title} like {title}', async () => {
      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Page title: {Title}',
      })

      expect(userPrompt).toBe('Page title: Test Page')
    })

    it('lowercases an unmatched {Name} to {name}', async () => {
      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Greet {Name}',
      })

      expect(userPrompt).toBe('Greet {name}')
    })

    it('keeps a placeholder without a matching field in braces', async () => {
      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Use {0}, {count} and {{x}} for {title}',
      })

      expect(userPrompt).toBe('Use {0}, {count} and {{x}} for Test Page')
    })
  })

  describe('selection and response format', () => {
    it('prepends responseFormat as a <response_format> block', async () => {
      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Write something',
        responseFormat: 'markdown',
      })

      expect(userPrompt).toBe('<response_format>markdown</response_format>\n\nWrite something')
    })

    it('leaves out an empty selection', async () => {
      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Edit this',
        selection: '',
      })

      expect(userPrompt).toBe('Edit this')
    })
  })

  describe('resolution scope', () => {
    const literalText =
      'Use {0} and {count} for {{x}}, {Name}, @page://about and @skill://brand-voice.'

    beforeEach(() => {
      mockUsePluginContext.mockReturnValue(
        createPluginConfig({
          skills: [
            {
              id: 'brand-voice',
              label: 'Brand Voice',
              instructions: 'Write casually.',
            },
          ],
        }),
      )
    })

    it('keeps the selection as is next to the resolved prompt', async () => {
      const { systemPrompt, userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Improve the text for {title}',
        selection: literalText,
        responseFormat: 'text',
      })

      expect(userPrompt).toBe(
        `<response_format>text</response_format>\n\n<selection>\n${literalText}\n</selection>\n\nImprove the text for Test Page`,
      )
      expect(systemPrompt).toBeUndefined()
      expect(mockPagesGet).not.toHaveBeenCalled()
    })

    it("resolves no reference token or placeholder inside a placeholder's value", async () => {
      mockCurrentContent = { body: literalText }

      const { systemPrompt, userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Summarize {body}',
      })

      expect(userPrompt).toBe(`Summarize ${literalText}`)
      expect(systemPrompt).toBeUndefined()
      expect(mockPagesGet).not.toHaveBeenCalled()
    })
  })

  describe('page references', () => {
    it('warns about an unreadable reference and leaves it out of the context', async () => {
      mockPagesGet.mockRejectedValue(new Error('Not found'))

      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Summarize @page://gone',
      })

      expect(userPrompt).toBe('Summarize @page://gone')
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('gone'))
    })
  })

  describe('content language', () => {
    afterEach(() => {
      mockLanguage = singleLanguage
    })

    it('names the language code where the locale has no region', async () => {
      mockLanguage = { code: 'fr', name: 'Français' }

      const { userPrompt } = await resolveEditorPrompt({ userPrompt: 'Write an intro' })

      expect(userPrompt).toContain('<content_language>Français (fr)</content_language>')
    })

    it('appends the content language with its region after the reference pages and the view content', async () => {
      mockLanguage = { code: 'de', name: 'Deutsch' }
      mockPagesGet.mockResolvedValue({ title: 'About', content: {} })

      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Summarize @page://about',
        viewContent: { title: 'Kyoto' },
      })

      expect(userPrompt).toMatch(
        /<\/reference_page>\n\n<view_content>\n\{"title":"Kyoto"\}\n<\/view_content>\n\n<content_language>Deutsch \(de_CH\)<\/content_language>$/,
      )
    })
  })

  describe('skills', () => {
    beforeEach(() => {
      mockUsePluginContext.mockReturnValue(
        createPluginConfig({
          skills: [
            {
              id: 'brand-voice',
              label: 'Brand Voice',
              instructions: 'Write casually.',
            },
            {
              id: 'be-brief',
              label: 'Be Brief',
              instructions: 'Cut every unnecessary word.',
            },
          ],
        }),
      )
    })

    it('escapes quotes, ampersands, and angle brackets in the label attribute', async () => {
      mockUsePluginContext.mockReturnValue(
        createPluginConfig({
          skills: [
            {
              id: 'tricky',
              label: `Wörter & "Sätze" <case>`,
              instructions: 'Do things.',
            },
          ],
        }),
      )

      const { systemPrompt } = await resolveEditorPrompt({
        userPrompt: 'Write @skill://tricky',
      })

      expect(systemPrompt).toContain(
        `<skill name="Wörter &amp; &quot;Sätze&quot; &lt;case&gt;">\nDo things.\n</skill>`,
      )
    })

    it.each([
      {
        position: 'between words',
        userPrompt: 'Foo @skill://brand-voice @skill://be-brief bar',
      },
      {
        position: 'at the start and end',
        userPrompt: '@skill://brand-voice Foo bar @skill://be-brief',
      },
    ])('collapses stripped tokens $position to Foo bar', async ({ userPrompt: prompt }) => {
      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: prompt,
      })

      expect(userPrompt).toBe('Foo bar')
    })

    it('strips only horizontal whitespace after the token, leaving newlines', async () => {
      const { userPrompt } = await resolveEditorPrompt({
        userPrompt: 'First line\n@skill://brand-voice\nSecond line',
      })

      expect(userPrompt).toBe('First line\n\nSecond line')
    })

    it('joins systemPrompt and <skill> blocks with blank lines', async () => {
      const { systemPrompt } = await resolveEditorPrompt({
        userPrompt: '@skill://brand-voice @skill://be-brief write a headline',
        systemPrompt: 'You are a writer.',
      })

      expect(systemPrompt).toBe(
        [
          'You are a writer.',
          `<skill name="Brand Voice">\nWrite casually.\n</skill>`,
          `<skill name="Be Brief">\nCut every unnecessary word.\n</skill>`,
        ].join('\n\n'),
      )
    })

    it('keeps @page:// tokens while stripping @skill:// tokens', async () => {
      mockPagesGet.mockResolvedValue({
        title: 'About',
        content: { body: 'We are great' },
      })

      const { systemPrompt, userPrompt } = await resolveEditorPrompt({
        userPrompt: '@skill://brand-voice Summarize @page://about',
      })

      expect(systemPrompt).toBe(`<skill name="Brand Voice">\nWrite casually.\n</skill>`)
      expect(userPrompt).toBe(
        `Summarize @page://about\n\n<reference_page id="about">\n{"title":"About","body":"We are great"}\n</reference_page>`,
      )
    })

    it('strips an unknown skill id without adding a <skill> block', async () => {
      mockUsePluginContext.mockReturnValue(createPluginConfig())

      const { systemPrompt, userPrompt } = await resolveEditorPrompt({
        userPrompt: 'Write @skill://typo something',
      })

      expect(systemPrompt).toBeUndefined()
      expect(userPrompt).toBe('Write something')
    })

    it('returns an undefined systemPrompt without tokens or an input systemPrompt', async () => {
      const { systemPrompt } = await resolveEditorPrompt({
        userPrompt: 'Write a headline',
      })

      expect(systemPrompt).toBeUndefined()
    })
  })
})

function createMockModel() {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: [] }),
    }),
  })
}
