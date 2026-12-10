import type {
  LanguageModelV4FunctionTool,
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider'

const JSON_TOOL_NAME = 'json'

/**
 * Has the model answer a JSON response format through a tool it is asked, not
 * forced, to call, and hands on the tool's input as the text of the response.
 *
 * As a response format, Anthropic compiles the schema into a grammar and
 * refuses the one of a blocks field with some six block types: "The compiled
 * grammar is too large". The AI SDK's own `jsonTool` mode forces the tool
 * call, which Claude Sonnet 5.5 and Claude Opus 5.5 refuse in turn.
 */
export const jsonToolMiddleware: LanguageModelV4Middleware = {
  specificationVersion: 'v4',

  async transformParams({ type, params }) {
    const { responseFormat } = params

    // Only `wrapStream` turns the tool's input back into text.
    if (type !== 'stream' || responseFormat?.type !== 'json' || !responseFormat.schema) {
      return params
    }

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
      prompt: [
        ...params.prompt.slice(0, systemMessageCount),
        { role: 'system', content: `Respond by calling the \`${JSON_TOOL_NAME}\` tool.` },
        ...params.prompt.slice(systemMessageCount),
      ],
    }
  },

  async wrapStream({ doStream, params }) {
    const result = await doStream()
    const hasJsonTool = params.tools?.some(
      (tool): tool is LanguageModelV4FunctionTool =>
        tool.type === 'function' && tool.name === JSON_TOOL_NAME,
    )

    return hasJsonTool
      ? { ...result, stream: result.stream.pipeThrough(readJsonToolInputAsText()) }
      : result
  },
}

function readJsonToolInputAsText() {
  let toolInputId: string | undefined
  // A model free to call the tool may write a sentence first, or answer in
  // text alone. Which one it is shows only once the tool call starts or the
  // response ends.
  let heldTextParts: LanguageModelV4StreamPart[] = []

  return new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
    transform(part, controller) {
      switch (part.type) {
        case 'text-start':
        case 'text-delta':
        case 'text-end':
          if (!toolInputId) heldTextParts.push(part)
          break
        case 'tool-input-start':
          if (part.toolName !== JSON_TOOL_NAME) return controller.enqueue(part)
          toolInputId = part.id
          heldTextParts = []
          controller.enqueue({ type: 'text-start', id: part.id })
          break
        case 'tool-input-delta':
          controller.enqueue(part.id === toolInputId ? { ...part, type: 'text-delta' } : part)
          break
        case 'tool-input-end':
          controller.enqueue(part.id === toolInputId ? { ...part, type: 'text-end' } : part)
          break
        case 'tool-call':
          if (part.toolName !== JSON_TOOL_NAME) controller.enqueue(part)
          break
        case 'finish':
          for (const heldTextPart of heldTextParts) controller.enqueue(heldTextPart)
          controller.enqueue(
            toolInputId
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
