import type { OpenAIProvider } from '@ai-sdk/openai'
import type { LanguageModelV4, ProviderV4, SharedV4ProviderOptions } from '@ai-sdk/provider'
import type { FilePart, FlexibleSchema, Output as OutputNamespace, UserModelMessage } from 'ai'
import type { Panel, PanelLanguageInfo } from 'kirby-types'
import type { LogLevel } from 'kirbyuse'
import type { ModelProvider, ProviderDefinition, ReasoningEffort } from '../constants'
import type { OutputFormat, PluginConfig, ProviderConfig } from '../types'
import { useContent, usePanel } from 'kirbyuse'
import { isObject } from 'utilful'
import { toReducedBlob } from 'utilful/image'
import {
  DEFAULT_REASONING_EFFORT,
  PLUGIN_PROXY_API_ROUTE,
  PROVIDER_AUTH_HEADERS,
  PROVIDER_REGISTRY,
  PROXY_STAND_IN_API_KEY,
  REASONING_EFFORTS,
  STORAGE_KEY_PREFIX,
  SUPPORTED_PROVIDERS,
} from '../constants'
import { loadAIModule } from '../utils/ai'
import { createContentContext, createReferencePageContent } from '../utils/content'
import { CopilotError } from '../utils/error'
import { createHtmlChunking } from '../utils/html-chunking'
import { jsonToolMiddleware } from '../utils/json-tool'
import { parseProviderPrefix } from '../utils/models'
import { extractPageRefIds } from '../utils/page-tokens'
import { throwOnWebServerError, watchForProxyError } from '../utils/proxy'
import { extractSkillRefIds, stripSkillRefTokens } from '../utils/skill-tokens'
import { resolvePlaceholders } from '../utils/template'
import { useLogger } from './logger'
import { usePluginContext } from './plugin'
import { resolveSkillRefs } from './skills'

const DEFAULT_PLAYGROUND_MODEL_PROVIDER = 'google'

export type ConversationMessage =
  | {
      role: 'user'
      content: string
      files?: File[]
      /** Skills in effect for the prompt, which a follow-up keeps. */
      skillIds?: string[]
    }
  | { role: 'assistant'; content: string }

export async function useStreamText({
  userPrompt,
  systemPrompt,
  output,
  outputSchema,
  responseFormat,
  files = [],
  history = [],
  logLevel = 1,
  abortSignal,
  model: injectedModel,
  providerOptions: injectedProviderOptions,
}: {
  userPrompt: string
  systemPrompt?: string
  output?: OutputNamespace.Output
  /**
   * Plain schema alternative to `output` for third-party plugins, so no raw
   * AI SDK values cross the plugin seam (which would couple both plugins to
   * the same SDK version).
   */
  outputSchema?: FlexibleSchema
  responseFormat?: OutputFormat
  files?: File[]
  /** Earlier messages of the conversation that `userPrompt` continues, oldest first. */
  history?: ConversationMessage[]
  logLevel?: LogLevel
  abortSignal?: AbortSignal
  /** Language model to use instead of the configured one (useful for testing). */
  model?: LanguageModelV4
  /** Provider options to use instead of the configured ones (useful for testing). */
  providerOptions?: SharedV4ProviderOptions
}) {
  const logger = useLogger()

  const { model, reasoning, providerOptions } = injectedModel
    ? {
        model: injectedModel,
        reasoning: undefined,
        providerOptions: injectedProviderOptions,
      }
    : await resolveLanguageModel()

  if (import.meta.env.DEV) {
    logLevel = 3
  }

  const { Output, streamText, smoothStream } = await loadAIModule()
  const resolvedOutput =
    output ?? (outputSchema ? Output.object({ schema: outputSchema }) : undefined)

  const fileParts = await toFileParts(files)
  const historyMessages = await Promise.all(
    history.map(async (message) =>
      message.role === 'user'
        ? toUserMessage(message.content, await toFileParts(message.files))
        : message,
    ),
  )

  if (logLevel > 1) {
    logger.info('System prompt:', systemPrompt)
    logger.info('User prompt:', userPrompt)
  }

  let firstStreamError: unknown

  const result = streamText({
    model,
    reasoning,
    providerOptions,
    output: resolvedOutput,
    instructions: systemPrompt || undefined,
    ...(fileParts.length > 0 || historyMessages.length > 0
      ? { messages: [...historyMessages, toUserMessage(userPrompt, fileParts)] }
      : { prompt: userPrompt }),
    ...(!resolvedOutput && {
      experimental_transform: smoothStream({
        chunking: responseFormat === 'rich-text' ? createHtmlChunking() : 'line',
      }),
    }),
    abortSignal,
    // The provider's own error reaches this callback and nowhere else: error
    // parts never enter `textStream`, and the result promises either reject
    // with the SDK's own `NoOutputGeneratedError` or settle with what arrived
    // before the failure.
    onError({ error }) {
      firstStreamError ??= error
    },
  })

  // Surface silent SDK coercions, e.g. reasoning dropped for models that
  // don't support it (stream errors are already recorded via `onError`).
  Promise.resolve(result.warnings)
    .then((warnings) => {
      if (warnings?.length) {
        logger.warn('AI SDK call warnings:', warnings)
      }
    })
    .catch(() => {})

  async function* surfaceRunFailure<T>(stream: AsyncIterable<T>) {
    yield* stream
    // Parts also run out when the provider fails mid-stream, so the stream
    // ending is no proof that the run succeeded.
    if (firstStreamError) throw firstStreamError
  }

  async function resolveOutput() {
    let output: Awaited<typeof result.output>

    try {
      output = await result.output
    } catch (error) {
      throw firstStreamError ?? error
    }

    // The text that arrived before the failure can still parse into a complete
    // output, which would hand the consumer a result the provider disowned.
    if (firstStreamError) throw firstStreamError

    return output
  }

  return {
    get textStream() {
      return surfaceRunFailure(result.textStream)
    },
    get partialOutputStream() {
      return surfaceRunFailure(result.partialOutputStream)
    },
    get output() {
      return resolveOutput()
    },
  }
}

export async function resolveLanguageModel({
  isInlineSuggestion = false,
}: {
  isInlineSuggestion?: boolean
} = {}) {
  const panel = usePanel()
  const { config } = await usePluginContext()

  const { provider, providerConfig, isPlayground, reasoningEffortOverride } =
    resolveProviderSelection(config, isInlineSuggestion)
  const providerClient = await createProviderClient({
    provider,
    providerConfig,
    isPlayground,
    panel,
  })
  const modelId = resolveModelId({
    provider,
    providerConfig,
    isInlineSuggestion,
  })

  // Support for OpenAI-compatible gateways that don't support `/v1/responses`,
  // e.g. Cloudflare AI Gateway.
  const providerModel =
    provider === 'openai' && providerConfig.api === 'chat'
      ? (providerClient as OpenAIProvider).chat(modelId)
      : providerClient.languageModel(modelId)
  const { defaultOptions }: ProviderDefinition = PROVIDER_REGISTRY[provider]
  const reasoning: ReasoningEffort = isInlineSuggestion
    ? 'none'
    : (reasoningEffortOverride ?? config.reasoningEffort ?? DEFAULT_REASONING_EFFORT)
  const options = {
    ...defaultOptions,
    ...(isObject(providerConfig.options) ? providerConfig.options : {}),
  }
  const providerOptions = Object.keys(options).length > 0 ? { [provider]: options } : undefined
  const { wrapLanguageModel } = await loadAIModule()
  const model =
    provider === 'anthropic'
      ? wrapLanguageModel({ model: providerModel, middleware: jsonToolMiddleware })
      : providerModel

  return {
    model,
    reasoning,
    providerOptions,
  }
}

/**
 * Resolves placeholders and reference tokens in an editor prompt and wraps
 * it with the selection, the response format, the view content, and the
 * content language.
 *
 * @remarks
 * Resolution never reaches into the selection or a placeholder's value.
 * Skill references are stripped whether their skill is configured or not, so
 * they never reach the model, while page references stay in place so the
 * model can correlate them with the appended `<reference_page>` blocks.
 */
export async function resolveEditorPrompt({
  systemPrompt,
  userPrompt,
  selection,
  viewContent,
  responseFormat,
  history = [],
}: {
  systemPrompt?: string
  userPrompt: string
  selection?: string
  viewContent?: Record<string, unknown>
  responseFormat?: OutputFormat
  history?: ConversationMessage[]
}) {
  const { config } = await usePluginContext()

  // A follow-up revises a result its history's skills shaped, so it keeps them.
  const { resolvedSkills, unknownSkillIds } = resolveSkillRefs(config.skills ?? [], [
    ...(history.findLast((message) => message.role === 'user')?.skillIds ?? []),
    ...extractSkillRefIds(userPrompt),
  ])

  if (unknownSkillIds.length > 0) {
    useLogger().warn(
      `Unknown skill id(s) stripped without injecting instructions: ${unknownSkillIds.join(', ')}`,
    )
  }

  const skillBlocks = resolvedSkills.map(
    (skill) => `<skill name="${escapeXmlAttribute(skill.label)}">\n${skill.instructions}\n</skill>`,
  )

  const systemPromptWithContext =
    [systemPrompt, ...skillBlocks].filter(Boolean).join('\n\n') || undefined

  let userPromptWithContext = buildUserPrompt(
    resolvePlaceholders(stripSkillRefTokens(userPrompt), createContentContext()),
    { responseFormat, selection },
  )

  const uniquePageIds = [...new Set(extractPageRefIds(userPrompt))]
  if (uniquePageIds.length > 0) {
    const panel = usePanel()

    const referencedPages = await Promise.all(
      uniquePageIds.map(async (requestedPageId) => {
        // An unreadable reference – deleted or beyond the user's permissions –
        // drops out of the context instead of failing the run.
        try {
          return {
            requestedPageId,
            page: (await panel.api.pages.get(panel.api.pages.id(requestedPageId), {
              select: ['id', 'title', 'content'],
            })) as {
              id: string
              title: string
              content: Record<string, unknown>
            },
          }
        } catch {}
      }),
    )

    const resolvedPages = referencedPages.filter((reference) => reference !== undefined)
    const resolvedPageIds = new Set(resolvedPages.map((reference) => reference.requestedPageId))
    const unreadablePageIds = uniquePageIds.filter((id) => !resolvedPageIds.has(id))

    if (unreadablePageIds.length > 0) {
      useLogger().warn(
        `Unreadable page id(s) left out of the prompt context: ${unreadablePageIds.join(', ')}`,
      )
    }

    const pageContextBlocks = resolvedPages
      .map(
        ({ requestedPageId, page }) =>
          `<reference_page id="${escapeXmlAttribute(requestedPageId)}">\n${JSON.stringify(createReferencePageContent(page))}\n</reference_page>`,
      )
      .join('\n\n')

    if (pageContextBlocks) {
      userPromptWithContext += `\n\n${pageContextBlocks}`
    }
  }

  if (viewContent && Object.keys(viewContent).length > 0) {
    userPromptWithContext += `\n\n<view_content>\n${JSON.stringify(viewContent)}\n</view_content>`
  }

  // Last: an editor prompt in another language outweighs a block ahead of it.
  const { language, languages } = usePanel()
  if (language.code) {
    const contentLanguage = languages.find(({ code }) => code === language.code)!
    userPromptWithContext += `\n\n<content_language>${describeLanguage(contentLanguage)}</content_language>`
  }

  return {
    systemPrompt: systemPromptWithContext,
    userPrompt: userPromptWithContext,
    skillIds: resolvedSkills.map((skill) => skill.id),
  }
}

/** "Deutsch" alone may be German as written in Germany, Austria, or Switzerland. */
function describeLanguage({ code, name, locale }: PanelLanguageInfo) {
  // Keyed by server-dependent constants, so `LC_ALL` can't be told from a
  // category in another language, such as `LC_NUMERIC` set to `en_US`.
  const region = Object.values(locale).find((value) => value.startsWith(`${code}_`)) ?? code

  // Drops the encoding: `de_CH.utf-8`
  return `${name} (${region.replace(/\.[^@]*/, '')})`
}

async function toFileParts(files: File[] = []): Promise<FilePart[]> {
  return Promise.all(
    files
      .filter((file) => file.type.startsWith('image/') || file.type === 'application/pdf')
      .map(async (file) => {
        if (file.type === 'application/pdf') {
          return {
            type: 'file',
            mediaType: 'application/pdf',
            data: new Uint8Array(await file.arrayBuffer()),
          }
        }

        const reducedBlob = await toReducedBlob(file, { maxDimension: 2048 })
        return {
          type: 'file',
          // Subtype is auto-detected from the binary data.
          mediaType: 'image',
          data: new Uint8Array(await reducedBlob.arrayBuffer()),
        }
      }),
  )
}

function toUserMessage(text: string, fileParts: FilePart[]): UserModelMessage {
  return {
    role: 'user',
    content: [{ type: 'text', text }, ...fileParts],
  }
}

function buildUserPrompt(
  prompt: string,
  {
    responseFormat,
    selection,
  }: {
    responseFormat?: OutputFormat
    selection?: string
  },
) {
  return [
    responseFormat && `<response_format>${responseFormat}</response_format>`,
    selection && `<selection>\n${selection}\n</selection>`,
    prompt,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Applies playground overrides and validates the provider selection.
 */
function resolveProviderSelection(config: PluginConfig, isInlineSuggestion: boolean) {
  // Direct browser transport (session-stored key) is only for the deployed
  // playground, where no server-side keys exist – on localhost, requests keep
  // going through the PHP proxy with the keys from the Kirby config.
  const isPlayground = __PLAYGROUND__ && !window.location.hostname.includes('localhost')
  let reasoningEffortOverride: ReasoningEffort | undefined

  if (!isInlineSuggestion && __PLAYGROUND__) {
    config = JSON.parse(JSON.stringify(config))
    const { currentContent } = useContent()

    const selectedProvider = currentContent.value.modelprovider || DEFAULT_PLAYGROUND_MODEL_PROVIDER
    config.provider = selectedProvider

    // Widened lookup: the content-sourced provider is unvalidated here.
    const providerDefinitions: Record<string, ProviderDefinition | undefined> = PROVIDER_REGISTRY
    const modelField = providerDefinitions[selectedProvider]?.playgroundModelField
    const selectedModel = modelField ? currentContent.value[modelField] : undefined

    if (selectedModel) {
      config.providers[selectedProvider] ??= {}
      config.providers[selectedProvider].model = selectedModel
    }

    const selectedReasoningEffort = currentContent.value.reasoningeffort
    if (REASONING_EFFORTS.includes(selectedReasoningEffort)) {
      reasoningEffortOverride = selectedReasoningEffort
    }
  }

  if (!config.provider || !SUPPORTED_PROVIDERS.includes(config.provider as ModelProvider)) {
    throw new CopilotError(
      `Unsupported provider "${config.provider}". Supported providers: ${SUPPORTED_PROVIDERS.join(', ')}. Check "johannschopplich.copilot.provider" in your Kirby config.`,
    )
  }

  const provider = config.provider as ModelProvider
  const providerConfig = config.providers[provider] ?? {}

  return { provider, providerConfig, isPlayground, reasoningEffortOverride }
}

/**
 * Instantiates an AI SDK provider client, wiring the PHP proxy fetch when
 * running in the Panel and the session-stored key in playground mode.
 */
async function createProviderClient({
  provider,
  providerConfig,
  isPlayground,
  panel,
}: {
  provider: ModelProvider
  providerConfig: ProviderConfig
  isPlayground: boolean
  panel: Panel
}): Promise<ProviderV4> {
  const aiModule = await loadAIModule()
  const createProvider = aiModule[PROVIDER_REGISTRY[provider].factory]

  if (!isPlayground && !providerConfig.hasApiKey) {
    throw new CopilotError(
      `Missing API key for the "${provider}" provider. Add "apiKey" to "johannschopplich.copilot.providers.${provider}" in your Kirby config.`,
    )
  }

  const proxyFetch: typeof globalThis.fetch = async (url, options) => {
    const headers = new Headers(options?.headers)

    // The proxy adds the API key. An `Authorization` header set here would
    // also replace the browser's credentials for HTTP auth in front of the site.
    for (const name of PROVIDER_AUTH_HEADERS) {
      headers.delete(name)
    }

    headers.set('X-CSRF', panel.api.csrf)
    headers.set('X-Proxy-Target', String(url))

    const response = await fetch(
      `${panel.api.endpoint}/${PLUGIN_PROXY_API_ROUTE}?provider=${provider}`,
      { ...options, credentials: 'same-origin', headers },
    )

    throwOnWebServerError(response)

    return response.body
      ? new Response(response.body.pipeThrough(watchForProxyError()), response)
      : response
  }

  return createProvider({
    baseURL: providerConfig.baseUrl || undefined,
    apiKey: !isPlayground
      ? PROXY_STAND_IN_API_KEY
      : (sessionStorage.getItem(`${STORAGE_KEY_PREFIX}apiKey`) ?? undefined),
    fetch: !isPlayground ? proxyFetch : undefined,
    ...(provider === 'anthropic' && isPlayground
      ? { headers: { 'anthropic-dangerous-direct-browser-access': 'true' } }
      : undefined),
  })
}

function resolveModelId({
  provider,
  providerConfig,
  isInlineSuggestion,
}: {
  provider: ModelProvider
  providerConfig: ProviderConfig
  isInlineSuggestion: boolean
}): string {
  const prefixProvider = parseProviderPrefix(providerConfig.model ?? '')

  // A default completion model under another provider's prefix would 404.
  if (
    isInlineSuggestion &&
    !providerConfig.completionModel &&
    prefixProvider &&
    prefixProvider !== provider
  ) {
    throw new CopilotError(
      `Cannot derive a default completionModel for the "${provider}" provider with the model "${providerConfig.model}" of another provider. Set "completionModel" explicitly in "johannschopplich.copilot.providers.${provider}" in your Kirby config.`,
    )
  }

  const defaultCompletionModel = PROVIDER_REGISTRY[provider].defaultCompletionModel
  const providerPrefix = prefixProvider ? `${prefixProvider}/` : ''
  const modelId = isInlineSuggestion
    ? providerConfig.completionModel || providerPrefix + defaultCompletionModel
    : providerConfig.model

  if (!modelId) {
    throw new CopilotError(
      `Missing ${isInlineSuggestion ? 'completionModel' : 'model'} for the "${provider}" provider. Add it to "johannschopplich.copilot.providers.${provider}" in your Kirby config.`,
    )
  }

  return modelId
}

function escapeXmlAttribute(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}
