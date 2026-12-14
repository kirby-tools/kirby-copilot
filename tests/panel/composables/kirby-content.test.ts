import type { KirbyBlocksFieldProps } from "kirby-types";
import { expect, it, vi } from "vitest";
import {
  getBlockSchemaContext,
  useBlocks,
} from "../../../src/panel/composables/kirby-content";
import { fieldToZodSchema } from "../../../src/panel/schemas/fields";
import { field, fieldset } from "../utils";

const note = fieldset({
  type: "note",
  name: "Note",
  fields: { text: field({ type: "text", name: "text" }) },
});
const heading = fieldset({
  type: "heading",
  name: "Heading",
  fields: { text: field({ type: "text", name: "text" }) },
});

vi.stubGlobal("window", {
  panel: { api: { get: vi.fn(async () => [note, heading]) } },
});

vi.mock("../../../src/panel/utils/ai", () => ({
  loadAISDK: () => import("../../../src/assets/ai"),
}));

vi.mock("../../../src/panel/composables/plugin", () => ({
  usePluginContext: async () => ({ config: {} }),
}));

it("getZodSchema leaves out a block type Kirby disables", async () => {
  const schema = await useBlocks().getZodSchema(
    field({
      type: "blocks",
      name: "body",
      fieldsets: {
        note: { ...note, disabled: false },
        heading: { ...heading, disabled: true },
      },
    }) as unknown as KirbyBlocksFieldProps,
  );

  expect(() =>
    schema.parse({ type: "note", content: { text: "Hi" } }),
  ).not.toThrow();
  expect(() =>
    schema.parse({ type: "heading", content: { text: "Hi" } }),
  ).toThrow();
});

it("getBlockSchemaContext gives a blocks field in a structure row its block types", async () => {
  const schema = fieldToZodSchema(
    field({
      type: "structure",
      name: "chapters",
      fields: {
        body: field({ type: "blocks", name: "body", fieldsets: ["note"] }),
      },
    }) as any,
    await getBlockSchemaContext(),
  )!;

  expect(() =>
    schema.parse([{ body: [{ type: "note", content: { text: "Hi" } }] }]),
  ).not.toThrow();
  expect(() =>
    schema.parse([{ body: [{ type: "heading", content: { text: "Hi" } }] }]),
  ).toThrow();
});
