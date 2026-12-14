import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { Output, simulateReadableStream, streamText, wrapLanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { grammarFallbackMiddleware, jsonToolMiddleware } from '../../../src/panel/utils/json-tool'

const output = Output.object({ schema: z.object({ title: z.string() }) })

describe('jsonToolMiddleware', () => {
  it('offers the schema as a json tool the model is free to call, not as a response format', async () => {
    const { model, result } = run([finish('stop')])
    await result.consumeStream()

    const { prompt, responseFormat, toolChoice, tools } = model.doStreamCalls[0]!

    expect(responseFormat).toBeUndefined()
    expect(toolChoice).toEqual({ type: 'auto' })
    expect(tools).toMatchObject([{ name: 'json', inputSchema: { required: ['title'] } }])
    expect(prompt).toMatchObject([
      { role: 'system', content: 'Write briefly.' },
      { role: 'system', content: 'Respond by calling the `json` tool.' },
      { role: 'user' },
    ])
  })

  it('reads the output from the input of the json tool, without the text before it', async () => {
    const { result } = run([
      { type: 'text-start', id: 'text' },
      { type: 'text-delta', id: 'text', delta: 'Here it comes.' },
      { type: 'text-end', id: 'text' },
      { type: 'tool-input-start', id: 'call', toolName: 'json' },
      { type: 'tool-input-delta', id: 'call', delta: '{"title":"Quiet' },
      { type: 'tool-input-delta', id: 'call', delta: ' garden"}' },
      { type: 'tool-input-end', id: 'call' },
      {
        type: 'tool-call',
        toolCallId: 'call',
        toolName: 'json',
        input: '{"title":"Quiet garden"}',
      },
      finish('tool-calls'),
    ])

    const partialOutputs = []
    for await (const partialOutput of result.partialOutputStream) partialOutputs.push(partialOutput)

    expect(partialOutputs).toEqual([{ title: 'Quiet' }, { title: 'Quiet garden' }])
    expect(await result.output).toEqual({ title: 'Quiet garden' })
    expect(await result.toolCalls).toEqual([])
    expect(await result.finishReason).toBe('stop')
  })

  it('reads the output from the first of two json tool inputs', async () => {
    const { result } = run([
      { type: 'tool-input-start', id: 'first', toolName: 'json' },
      { type: 'tool-input-delta', id: 'first', delta: '{"title":"Quiet garden"}' },
      { type: 'tool-input-end', id: 'first' },
      { type: 'tool-input-start', id: 'second', toolName: 'json' },
      { type: 'tool-input-delta', id: 'second', delta: '{"title":"Loud garden"}' },
      { type: 'tool-input-end', id: 'second' },
      finish('tool-calls'),
    ])

    const toolInputIds = []
    for await (const part of result.fullStream) {
      if (part.type.startsWith('tool-input')) toolInputIds.push((part as { id: string }).id)
    }

    expect(await result.output).toEqual({ title: 'Quiet garden' })
    expect(toolInputIds).not.toContain('second')
  })

  it('keeps the length finish reason of a json tool input the token limit cut off', async () => {
    const { result } = run([
      { type: 'tool-input-start', id: 'call', toolName: 'json' },
      { type: 'tool-input-delta', id: 'call', delta: '{"title":"Quiet' },
      finish('length'),
    ])
    await result.consumeStream()

    expect(await result.finishReason).toBe('length')
  })

  it('turns off parallel tool use beside the anthropic providerOptions of the request', async () => {
    const { model, result } = run([finish('stop')])
    await result.consumeStream()

    expect(model.doStreamCalls[0]!.providerOptions).toEqual({
      anthropic: { sendReasoning: false, disableParallelToolUse: true },
    })
  })

  it('reads the output from the text of a response that calls no tool', async () => {
    const { result } = run([
      { type: 'text-start', id: 'text' },
      { type: 'text-delta', id: 'text', delta: '{"title":"Quiet garden"}' },
      { type: 'text-end', id: 'text' },
      finish('stop'),
    ])

    expect(await result.output).toEqual({ title: 'Quiet garden' })
  })

  it('adds no json tool to a request without an output schema', async () => {
    const { model, result } = run([finish('stop')], null)
    await result.consumeStream()

    expect(model.doStreamCalls[0]!.tools).toBeUndefined()
  })
})

describe('grammarFallbackMiddleware', () => {
  const toolAnswer: LanguageModelV4StreamPart[] = [
    { type: 'tool-input-start', id: 'call', toolName: 'json' },
    { type: 'tool-input-delta', id: 'call', delta: '{"title":"Quiet garden"}' },
    { type: 'tool-input-end', id: 'call' },
    finish('tool-calls'),
  ]

  function runWithFallback(firstError: Error) {
    const errors: unknown[] = []
    let callIndex = 0
    const model = new MockLanguageModelV4({
      doStream: async () => {
        if (callIndex++ === 0) throw firstError
        return {
          stream: simulateReadableStream({
            chunks: [{ type: 'stream-start', warnings: [] }, ...toolAnswer],
          }),
        }
      },
    })
    const result = streamText({
      model: wrapLanguageModel({ model, middleware: grammarFallbackMiddleware }),
      output,
      prompt: 'Name a garden.',
      onError: ({ error }) => errors.push(error),
    })

    return { model, result, errors }
  }

  it('retries a response format whose grammar has too many states with the json tool', async () => {
    const { model, result } = runWithFallback(
      new Error('The specified schema produces a constraint that has too many states for serving.'),
    )

    expect(await result.output).toEqual({ title: 'Quiet garden' })
    expect(model.doStreamCalls[0]!.responseFormat).toMatchObject({ type: 'json' })
    expect(model.doStreamCalls[1]!.responseFormat).toBeUndefined()
    expect(model.doStreamCalls[1]!.tools).toMatchObject([{ name: 'json' }])
  })

  it('passes any other error through without a retry', async () => {
    const error = new Error('API key not valid.')
    const { model, result, errors } = runWithFallback(error)

    await expect(result.output).rejects.toThrow()
    expect(errors).toEqual([error])
    expect(model.doStreamCalls).toHaveLength(1)
  })
})

function run(parts: LanguageModelV4StreamPart[], runOutput: typeof output | null = output) {
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [{ type: 'stream-start', warnings: [] }, ...parts],
      }),
    }),
  })

  const result = streamText({
    model: wrapLanguageModel({ model, middleware: jsonToolMiddleware }),
    output: runOutput ?? undefined,
    instructions: 'Write briefly.',
    providerOptions: { anthropic: { sendReasoning: false } },
    prompt: 'Name a garden.',
  })

  return { model, result }
}

function finish(unified: 'stop' | 'tool-calls' | 'length'): LanguageModelV4StreamPart {
  return {
    type: 'finish',
    finishReason: { unified, raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
  }
}
