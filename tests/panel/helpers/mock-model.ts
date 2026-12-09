import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

export function createTextModel(deltas: string[]) {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: createAnswerChunks(deltas) }),
    }),
  })
}

/** Creates a model that answers each run with the next of `answers`. */
export function createAnswerModel(...answers: string[]) {
  let runIndex = 0

  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: createAnswerChunks([answers[runIndex++]!]) }),
    }),
  })
}

function createAnswerChunks(deltas: string[]): LanguageModelV4StreamPart[] {
  return [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: '1' },
    ...deltas.map((delta): LanguageModelV4StreamPart => ({
      type: 'text-delta',
      id: '1',
      delta,
    })),
    { type: 'text-end', id: '1' },
    {
      type: 'finish',
      finishReason: { unified: 'stop', raw: undefined },
      usage: {
        inputTokens: {
          total: 1,
          noCache: undefined,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 1, text: undefined, reasoning: undefined },
      },
    },
  ]
}
