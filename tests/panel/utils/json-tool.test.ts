import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import {
  Output,
  simulateReadableStream,
  streamText,
  wrapLanguageModel,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { jsonToolMiddleware } from "../../../src/panel/utils/json-tool";

const output = Output.object({ schema: z.object({ title: z.string() }) });

describe("jsonToolMiddleware", () => {
  it("offers the schema as a json tool the model is free to call, not as a response format", async () => {
    const { model, result } = run([finish("stop")]);
    await result.consumeStream();

    const { prompt, responseFormat, toolChoice, tools } =
      model.doStreamCalls[0]!;

    expect(responseFormat).toBeUndefined();
    expect(toolChoice).toEqual({ type: "auto" });
    expect(tools).toMatchObject([
      { name: "json", inputSchema: { required: ["title"] } },
    ]);
    expect(prompt).toMatchObject([
      { role: "system", content: "Write briefly." },
      { role: "system", content: "Respond by calling the `json` tool." },
      { role: "user" },
    ]);
  });

  it("reads the output from the input of the json tool, without the text before it", async () => {
    const { result } = run([
      { type: "text-start", id: "text" },
      { type: "text-delta", id: "text", delta: "Here it comes." },
      { type: "text-end", id: "text" },
      { type: "tool-input-start", id: "call", toolName: "json" },
      { type: "tool-input-delta", id: "call", delta: '{"title":"Quiet' },
      { type: "tool-input-delta", id: "call", delta: ' garden"}' },
      { type: "tool-input-end", id: "call" },
      {
        type: "tool-call",
        toolCallId: "call",
        toolName: "json",
        input: '{"title":"Quiet garden"}',
      },
      finish("tool-calls"),
    ]);

    const partialOutputs = [];
    for await (const partialOutput of result.partialOutputStream)
      partialOutputs.push(partialOutput);

    expect(partialOutputs).toEqual([
      { title: "Quiet" },
      { title: "Quiet garden" },
    ]);
    expect(await result.output).toEqual({ title: "Quiet garden" });
    expect(await result.toolCalls).toEqual([]);
    expect(await result.finishReason).toBe("stop");
  });

  it("keeps the length finish reason of a json tool input the token limit cut off", async () => {
    const { result } = run([
      { type: "tool-input-start", id: "call", toolName: "json" },
      { type: "tool-input-delta", id: "call", delta: '{"title":"Quiet' },
      finish("length"),
    ]);
    await result.consumeStream();

    expect(await result.finishReason).toBe("length");
  });

  it("turns off parallel tool use beside the anthropic providerOptions of the request", async () => {
    const { model, result } = run([finish("stop")]);
    await result.consumeStream();

    expect(model.doStreamCalls[0]!.providerOptions).toEqual({
      anthropic: { sendReasoning: false, disableParallelToolUse: true },
    });
  });

  it("reads the output from the text of a response that calls no tool", async () => {
    const { result } = run([
      { type: "text-start", id: "text" },
      { type: "text-delta", id: "text", delta: '{"title":"Quiet garden"}' },
      { type: "text-end", id: "text" },
      finish("stop"),
    ]);

    expect(await result.output).toEqual({ title: "Quiet garden" });
  });

  it("adds no json tool to a request without an output schema", async () => {
    const { model, result } = run([finish("stop")], null);
    await result.consumeStream();

    expect(model.doStreamCalls[0]!.tools).toBeUndefined();
  });
});

function run(
  parts: LanguageModelV4StreamPart[],
  runOutput: typeof output | null = output,
) {
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [{ type: "stream-start", warnings: [] }, ...parts],
      }),
    }),
  });

  const result = streamText({
    model: wrapLanguageModel({ model, middleware: jsonToolMiddleware }),
    output: runOutput ?? undefined,
    instructions: "Write briefly.",
    providerOptions: { anthropic: { sendReasoning: false } },
    prompt: "Name a garden.",
  });

  return { model, result };
}

function finish(
  unified: "stop" | "tool-calls" | "length",
): LanguageModelV4StreamPart {
  return {
    type: "finish",
    finishReason: { unified, raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
  };
}
