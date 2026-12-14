import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
} from '@ai-sdk/provider'

const JSON_TOOL_NAME = 'json'

/**
 * As a response format, Anthropic refuses the schema of a blocks field with
 * several block types: "The compiled grammar is too large". The AI SDK's own
 * `jsonTool` mode forces the tool call, which Claude Sonnet 5.5 and Claude
 * Opus 5.5 refuse in turn.
 */
export const jsonToolMiddleware: LanguageModelV4Middleware = {
  specificationVersion: 'v4',

  // Only `wrapStream` turns the tool's input back into text.
  async transformParams({ type, params }) {
    return type === 'stream' ? toJsonToolParams(params) : params
  },

  async wrapStream({ doStream, params }) {
    return pipeJsonToolText(await doStream(), params)
  },
}

/**
 * Gemini refuses a response format whose grammar has "too many states", as
 * the schema of block types nested in each other's blocks fields does. Only
 * then does the run fall back to the json tool: Gemini follows a schema it
 * merely reads as a tool's input less closely, so smaller models miss enums.
 */
export const grammarFallbackMiddleware: LanguageModelV4Middleware = {
  specificationVersion: 'v4',

  async wrapStream({ doStream, params, model }) {
    try {
      return await doStream()
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('too many states'))) throw error

      const toolParams = toJsonToolParams(params)
      return pipeJsonToolText(await model.doStream(toolParams), toolParams)
    }
  },
}

function toJsonToolParams(params: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
  const { responseFormat } = params
  if (responseFormat?.type !== 'json' || !responseFormat.schema) return params

  const firstMessageIndex = params.prompt.findIndex((message) => message.role !== 'system')
  const systemMessageCount = firstMessageIndex < 0 ? params.prompt.length : firstMessageIndex

  return {
    ...params,
    responseFormat: undefined,
    tools: [
      ...(params.tools ?? []),
      {
        type: 'function',
        name: JSON_TOOL_NAME,
        description: 'Respond with a JSON object.',
        inputSchema: responseFormat.schema,
      },
    ],
    toolChoice: { type: 'auto' },
    providerOptions: {
      ...params.providerOptions,
      anthropic: { ...params.providerOptions?.anthropic, disableParallelToolUse: true },
    },
    prompt: [
      ...params.prompt.slice(0, systemMessageCount),
      { role: 'system', content: `Respond by calling the \`${JSON_TOOL_NAME}\` tool.` },
      ...params.prompt.slice(systemMessageCount),
    ],
  }
}

function pipeJsonToolText(result: LanguageModelV4StreamResult, params: LanguageModelV4CallOptions) {
  const hasJsonTool = params.tools?.some(
    (tool) => tool.type === 'function' && tool.name === JSON_TOOL_NAME,
  )

  return hasJsonTool
    ? { ...result, stream: result.stream.pipeThrough(createJsonToolTextTransform()) }
    : result
}

function createJsonToolTextTransform() {
  let jsonToolInputId: string | undefined
  // A model free to call the tool may write a sentence first, or answer in text alone.
  let heldTextParts: LanguageModelV4StreamPart[] = []
  // Gemini has no switch for parallel calls, and a second call would read as a
  // second JSON object in the same text.
  const ignoredInputIds = new Set<string>()

  return new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
    transform(part, controller) {
      switch (part.type) {
        case 'text-start':
        case 'text-delta':
        case 'text-end':
          if (!jsonToolInputId) heldTextParts.push(part)
          break
        case 'tool-input-start':
          if (part.toolName !== JSON_TOOL_NAME) {
            controller.enqueue(part)
            break
          }
          if (jsonToolInputId) {
            ignoredInputIds.add(part.id)
            break
          }
          jsonToolInputId = part.id
          heldTextParts = []
          controller.enqueue({ type: 'text-start', id: part.id })
          break
        case 'tool-input-delta':
          if (ignoredInputIds.has(part.id)) break
          controller.enqueue(part.id === jsonToolInputId ? { ...part, type: 'text-delta' } : part)
          break
        case 'tool-input-end':
          if (ignoredInputIds.has(part.id)) break
          controller.enqueue(part.id === jsonToolInputId ? { ...part, type: 'text-end' } : part)
          break
        case 'tool-call':
          if (part.toolName !== JSON_TOOL_NAME) controller.enqueue(part)
          break
        case 'finish':
          for (const heldTextPart of heldTextParts) controller.enqueue(heldTextPart)
          controller.enqueue(
            jsonToolInputId && part.finishReason.unified === 'tool-calls'
              ? { ...part, finishReason: { ...part.finishReason, unified: 'stop' } }
              : part,
          )
          break
        default:
          controller.enqueue(part)
      }
    },
  })
}
