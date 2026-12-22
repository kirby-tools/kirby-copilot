import type {
  KirbyBlock,
  KirbyBlocksFieldProps,
  KirbyLayout,
} from "kirby-types";
import { describe, expect, it, vi } from "vitest";
import {
  createValueNormalizer,
  getBlockSchemaContext,
  processFieldValues,
  useBlocks,
  useLayouts,
} from "../../../src/panel/composables/kirby-content";
import { fieldToZodSchema } from "../../../src/panel/schemas/fields";
import {
  blocksField,
  field,
  fieldset,
  layoutField,
  objectField,
  structureField,
} from "../utils";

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

const accordion = fieldset({
  type: "accordion",
  name: "Accordion",
  fields: {
    body: field({ type: "blocks", name: "body", fieldsets: ["note"] }),
  },
});

const iconOptions = Array.from({ length: 51 }, (_, index) => ({
  value: `icon-${index}`,
}));
const icon = field({ type: "select", name: "icon", options: iconOptions });
const iconTags = field({
  type: "multiselect",
  name: "tags",
  options: iconOptions,
});
const iconItem = fieldset({
  type: "iconItem",
  name: "Icon Item",
  fields: { icon, tags: iconTags },
});

vi.stubGlobal("window", {
  panel: {
    api: { get: vi.fn(async () => [note, heading, accordion, iconItem]) },
  },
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

it.each([
  ["blocks", useBlocks],
  ["layout", useLayouts],
])(
  "getZodSchema describes an item of a %s field with the label and help of the field",
  async (type, useSchema) => {
    const schema = await useSchema().getZodSchema(
      field({
        type,
        name: "body",
        label: "Notice",
        help: "Two blocks at most.",
        fieldsets: ["note"],
      }) as any,
    );

    expect(schema.description).toMatch(/^In "Notice", /);
    expect(schema.description).toContain("Help: Two blocks at most.");
  },
);

it("getZodSchema gives a blocks field in a block the block types its outer field does not allow", async () => {
  const schema = await useBlocks().getZodSchema(
    field({
      type: "blocks",
      name: "sections",
      fieldsets: ["accordion"],
    }) as unknown as KirbyBlocksFieldProps,
  );
  const accordionWith = (type: string) => ({
    type: "accordion",
    content: { body: [{ type, content: { text: "Hi" } }] },
  });

  expect(() => schema.parse(accordionWith("note"))).not.toThrow();
  expect(() => schema.parse(accordionWith("heading"))).toThrow();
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

it("getBlockSchemaContext leaves out a block type Kirby disables in a blocks field of a structure row", async () => {
  const schema = fieldToZodSchema(
    field({
      type: "structure",
      name: "chapters",
      fields: {
        body: field({
          type: "blocks",
          name: "body",
          fieldsets: {
            note: { ...note, disabled: false },
            heading: { ...heading, disabled: true },
          },
        }),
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

describe("createValueNormalizer", () => {
  const text = field({ type: "text", name: "text" });
  const body = blocksField("body", { note: { text } });
  const partial = (): Partial<KirbyBlock>[] => [
    { type: "note" },
    { type: "note" },
  ];

  it("gives the block at a position the same ID in every partial of a run", async () => {
    const normalizeValue = await createValueNormalizer();

    const first = normalizeValue(body, partial());
    const second = normalizeValue(body, partial());
    const [otherField] = normalizeValue(
      blocksField("intro", { note: { text } }),
      partial(),
    );

    expect(second.map((block) => block.id)).toEqual(
      first.map((block) => block.id),
    );
    expect(first[1]!.id).not.toBe(first[0]!.id);
    expect(otherField!.id).not.toBe(first[0]!.id);
  });

  it("gives a layout, its columns, and their blocks the same IDs in every partial of a run", async () => {
    const normalizeValue = await createValueNormalizer();
    const layout = layoutField("layout", { note: { text } });
    const layouts = () =>
      [
        { columns: [{ blocks: [{ type: "note" }] }, { blocks: [] }] },
      ] as unknown as [KirbyLayout];

    const [first] = normalizeValue(layout, layouts());
    const [second] = normalizeValue(layout, layouts());

    expect(second.id).toBe(first.id);
    expect(second.columns.map((column) => column.id)).toEqual(
      first.columns.map((column) => column.id),
    );
    expect(second.columns[0]!.blocks[0]!.id).toBe(
      first.columns[0]!.blocks[0]!.id,
    );
    expect(
      new Set([first.id, ...first.columns.map((column) => column.id)]).size,
    ).toBe(3);
  });

  it("starts a new run with new IDs", async () => {
    const [first] = (await createValueNormalizer())(body, partial());
    const [second] = (await createValueNormalizer())(body, partial());

    expect(second!.id).not.toBe(first!.id);
  });

  it("gives the blocks in a row of a structure field and in an object field their IDs", async () => {
    const normalizeValue = await createValueNormalizer();

    const rows = normalizeValue(structureField("faq", { body }), [
      { body: partial() },
      { body: partial() },
    ]);
    const object = normalizeValue(objectField("teaser", { body }), {
      body: partial(),
    });

    const blocks = [
      ...rows.flatMap((row) => row.body),
      ...object.body,
    ] as KirbyBlock[];
    expect(new Set(blocks.map((block) => block.id)).size).toBe(6);
  });

  it("gives the blocks in a block their IDs", async () => {
    const normalizeValue = await createValueNormalizer();
    const sections = blocksField("sections", { accordion: { body } });

    const [block] = normalizeValue(sections, [
      { type: "accordion", content: { body: partial() } },
      // A partial may end before the content of a block.
      { type: "accordion" },
    ] as Partial<KirbyBlock>[]);

    const nestedIds = (block!.content!.body as KirbyBlock[]).map(
      ({ id }) => id,
    );
    expect(new Set([block!.id, ...nestedIds]).size).toBe(3);
  });
  it("drops a value outside the options of a select past the enum limit", async () => {
    const normalizeValue = await createValueNormalizer();

    const [block] = normalizeValue(
      blocksField("list", { iconItem: { icon, tags: iconTags } }),
      [
        {
          type: "iconItem",
          content: { icon: "icon-99", tags: ["icon-1", "icon-99"] },
        },
      ] as Partial<KirbyBlock>[],
    );

    expect(block!.content).toEqual({ icon: "", tags: ["icon-1"] });
    expect(normalizeValue(icon, "icon-50")).toBe("icon-50");
  });

  it("keeps a new tag of a tags field with accept: all past the enum limit", async () => {
    const options = Array.from({ length: 51 }, (_, index) => ({
      value: `tag-${index}`,
    }));
    const tags = field({ type: "tags", name: "tags", accept: "all", options });

    expect((await createValueNormalizer())(tags, ["tag-1", "new"])).toEqual([
      "tag-1",
      "new",
    ]);
  });

  it("drops an entry outside the options of a select entry field past the enum limit", async () => {
    const icons = field({ type: "entries", name: "icons", field: icon });

    expect(
      (await createValueNormalizer())(icons, ["icon-1", "icon-99"]),
    ).toEqual(["icon-1"]);
  });
});

describe("processFieldValues", () => {
  const text = (name: string) => field({ type: "text", name });

  it("keeps the sub-fields of an object field that a run answers empty", async () => {
    const seo = objectField("seo", {
      metatitle: text("metatitle"),
      metadescription: text("metadescription"),
      priority: field({ type: "number", name: "priority" }),
    });

    const values = processFieldValues({
      object: {
        seo: { metatitle: "Bike Shop", metadescription: "", priority: null },
      },
      selectedFields: [seo],
      currentContent: {
        seo: {
          metatitle: "Shop",
          metadescription: "Bikes on Main Street",
          priority: 0.8,
        },
      },
      normalizeValue: await createValueNormalizer(),
    });

    expect(values).toEqual({
      seo: {
        metatitle: "Bike Shop",
        metadescription: "Bikes on Main Street",
        priority: 0.8,
      },
    });
  });

  it("writes back what an object field held for a run that answers all its sub-fields empty", async () => {
    const values = processFieldValues({
      object: { seo: { metatitle: "", priority: null } },
      selectedFields: [objectField("seo", { metatitle: text("metatitle") })],
      currentContent: { seo: "" },
      normalizeValue: await createValueNormalizer(),
    });

    expect(values).toEqual({ seo: "" });
  });

  it("appends the rows of a structure field to the rows it holds", async () => {
    const values = processFieldValues({
      object: { faq: [{ question: "New" }] },
      selectedFields: [structureField("faq", { question: text("question") })],
      currentContent: { faq: [{ question: "Mine" }] },
      normalizeValue: await createValueNormalizer(),
    });

    expect(values).toEqual({
      faq: [{ question: "Mine" }, { question: "New" }],
    });
  });

  it("writes back what a select past the enum limit held for a run that answers outside its options, in an object field too", async () => {
    const values = processFieldValues({
      object: { icon: "icon-99", link: { icon: "icon-99" } },
      selectedFields: [icon, objectField("link", { icon })],
      currentContent: { icon: "icon-1", link: { icon: "icon-2" } },
      normalizeValue: await createValueNormalizer(),
    });

    expect(values).toEqual({ icon: "icon-1", link: { icon: "icon-2" } });
  });
});
