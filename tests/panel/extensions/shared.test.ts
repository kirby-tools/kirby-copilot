// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { streamTextToField } from "../../../src/panel/extensions/shared";

vi.mock("kirbyuse", () => ({ usePanel: () => ({ drawer: {} }) }));

vi.mock("../../../src/panel/composables", () => ({
  ensurePlaygroundApiKey: () => true,
  runTextGeneration: ({
    sink,
  }: {
    sink: { write: (text: string) => void };
  }) => {
    sink.write("there");
    sink.write(" world");
    return { done: Promise.resolve() };
  },
}));

vi.mock("../../../src/panel/utils", () => ({
  getFieldPath: vi.fn(),
  openPromptDialog: async () => ({ prompt: "Go on", insertMode: "append" }),
}));

it.each([
  ["behind a sentence", "Hello.", " there world"],
  ["behind a space", "Hello ", "there world"],
  ["behind a line break", "Hello.\n", "there world"],
  ["in an empty field", "", "there world"],
])(
  "streamTextToField sets a result apart from the text before it: %s",
  async (_, textBefore, expected) => {
    let result = "";

    await streamTextToField(undefined, {
      appendText: (text) => (result += text),
      replaceText: vi.fn(),
      textBefore,
    });

    expect(result).toBe(expected);
  },
);
