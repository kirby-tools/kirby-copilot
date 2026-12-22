import type { KirbyOption } from "kirby-types";
import type { ZodArray, ZodType } from "zod";
import { describe, expect, it } from "vitest";
import { fieldToZodSchema } from "../../../src/panel/schemas/fields";
import { assertSchema, field } from "../utils";

describe("fieldToZodSchema", () => {
  describe("text-like fields", () => {
    it.each([
      ["text", "Title"],
      ["textarea", "Description"],
      ["markdown", "Content"],
      ["email", "Email"],
      ["url", "URL"],
      ["tel", "Phone"],
      ["slug", "Slug"],
      ["password", "Password"],
    ] as const)("accepts a string or null for a %s field", (type, label) => {
      const schema = assertSchema(
        fieldToZodSchema(field({ type, label, name: type })),
      );
      expect(schema.safeParse("sample-value").success).toBe(true);
      expect(schema.safeParse(null).success).toBe(true);
    });

    it("enforces minlength/maxlength constraints", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "text",
            label: "Username",
            name: "username",
            minlength: 3,
            maxlength: 10,
          }),
        ),
      );

      expect(() => schema.parse("ab")).toThrow();
      expect(() => schema.parse("a".repeat(11))).toThrow();
      expect(() => schema.parse("valid")).not.toThrow();
    });
  });

  describe("rich text fields", () => {
    it("accepts markup in a writer field with and without `inline`", () => {
      const blockSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "writer",
            label: "Content",
            name: "content",
            inline: false,
            counter: false,
          }),
        ),
      );
      const inlineSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "writer",
            label: "Content",
            name: "content",
            inline: true,
            counter: false,
          }),
        ),
      );

      expect(() => blockSchema.parse("<p>Block content</p>")).not.toThrow();
      expect(() =>
        inlineSchema.parse("Inline <strong>content</strong>"),
      ).not.toThrow();
    });

    it("accepts an HTML list string for a list field", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "list",
            label: "Items",
            name: "items",
          }),
        ),
      );
      expect(() =>
        schema.parse("<ul><li>Item 1</li><li>Item 2</li></ul>"),
      ).not.toThrow();
    });
  });

  describe("number fields", () => {
    it("rejects a non-number and enforces min and max on a range field", () => {
      const numberSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "number",
            label: "Count",
            name: "count",
          }),
        ),
      );
      const rangeSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "range",
            label: "Rating",
            name: "rating",
            min: 1,
            max: 5,
          }),
        ),
      );

      expect(() => numberSchema.parse(42)).not.toThrow();
      expect(() => numberSchema.parse("not a number")).toThrow();
      expect(() => rangeSchema.parse(0)).toThrow();
      expect(() => rangeSchema.parse(6)).toThrow();
      expect(() => rangeSchema.parse(3)).not.toThrow();
    });
  });

  describe("boolean fields", () => {
    it("accepts booleans only for a toggle field", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({ type: "toggle", label: "Featured", name: "featured" }),
        ),
      );

      expect(() => schema.parse(true)).not.toThrow();
      expect(() => schema.parse(false)).not.toThrow();
      expect(() => schema.parse("true")).toThrow();
    });
  });

  describe("selection fields", () => {
    const toOptions = (values: string[]): KirbyOption[] =>
      values.map((value) => ({
        value,
        text: value,
        disabled: false,
        icon: null,
        info: null,
      }));

    it.each([
      ["select", ["news", "blog", "event"]],
      ["radio", ["draft", "published"]],
      ["toggles", ["light", "dark"]],
    ] as const)(
      "accepts only declared options for a %s field",
      (type, values) => {
        const schema = assertSchema(
          fieldToZodSchema(
            field({
              type,
              label: "Choice",
              name: "choice",
              options: toOptions([...values]),
            }),
          ),
        );
        expect(() => schema.parse(values[0])).not.toThrow();
        expect(() => schema.parse("invalid")).toThrow();
      },
    );

    it.each([
      ["checkboxes", ["tech", "design", "business"]],
      ["multiselect", ["cat1", "cat2", "cat3"]],
      ["tags", ["web", "mobile", "api"]],
    ] as const)(
      "accepts declared options and an empty list for a %s field",
      (type, values) => {
        const schema = assertSchema(
          fieldToZodSchema(
            field({
              type,
              label: "Choices",
              name: "choices",
              options: toOptions([...values]),
            }),
          ),
        );
        expect(() => schema.parse([values[0], values[1]])).not.toThrow();
        expect(() => schema.parse(["invalid"])).toThrow();
        expect(() => schema.parse([])).not.toThrow();
      },
    );

    it("accepts only declared options for a select field whose option values are numbers", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "select",
            label: "Columns",
            name: "columns",
            options: [1, 2, 3].map((value) => ({
              value,
              text: String(value),
              disabled: false,
              icon: null,
              info: null,
            })),
          }),
        ),
      );

      expect(() => schema.parse("2")).not.toThrow();
      expect(() => schema.parse("4")).toThrow();
    });
  });

  describe("date/time fields", () => {
    it("accepts the matching format for date, date with time, and time fields", () => {
      const dateSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "date",
            label: "Published",
            name: "published",
          }),
        ),
      );
      const dateTimeSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "date",
            label: "Published",
            name: "published",
            time: true,
          }),
        ),
      );
      const timeSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "time",
            label: "Start",
            name: "start",
          }),
        ),
      );

      expect(() => dateSchema.parse("2023-12-25")).not.toThrow();
      expect(() => dateTimeSchema.parse("2023-12-25 14:30:00")).not.toThrow();
      expect(() => timeSchema.parse("14:30:00")).not.toThrow();
    });
  });

  describe("color and link fields", () => {
    it("accepts hex colors and page or external links", () => {
      const colorSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "color",
            label: "Theme",
            name: "theme",
          }),
        ),
      );
      const linkSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "link",
            label: "Related",
            name: "related",
          }),
        ),
      );

      expect(() => colorSchema.parse("#ff0000")).not.toThrow();
      expect(() => linkSchema.parse("page://abc123")).not.toThrow();
      expect(() => linkSchema.parse("https://example.com")).not.toThrow();
    });
  });

  describe("complex fields", () => {
    it("accepts rows matching `fields` for a structure field", () => {
      const withFields = assertSchema(
        fieldToZodSchema(
          field({
            type: "structure",
            label: "Items",
            name: "items",
            fields: {
              title: field({ type: "text", label: "Title", name: "title" }),
              description: field({
                type: "textarea",
                label: "Desc",
                name: "description",
              }),
            },
          }),
        ),
      );

      expect(() =>
        withFields.parse([{ title: "Item", description: "Desc" }]),
      ).not.toThrow();
    });

    it("accepts an object matching `fields` for an object field", () => {
      const withFields = assertSchema(
        fieldToZodSchema(
          field({
            type: "object",
            label: "Settings",
            name: "settings",
            fields: {
              title: field({ type: "text", label: "Title", name: "title" }),
              enabled: field({
                type: "toggle",
                label: "Enabled",
                name: "enabled",
              }),
            },
          }),
        ),
      );

      expect(() =>
        withFields.parse({ title: "Test", enabled: true }),
      ).not.toThrow();
    });

    it.each(["structure", "object"])(
      "leaves out a %s field without `fields`",
      (type) => {
        expect(
          fieldToZodSchema(field({ type, label: "Data", name: "data" }) as any),
        ).toBeUndefined();
      },
    );

    it("leaves out a blocks field without block schemas from a structure row", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "structure",
            label: "Sections",
            name: "sections",
            fields: {
              title: field({ type: "text", label: "Title", name: "title" }),
              body: field({ type: "blocks", label: "Body", name: "body" }),
            },
          }),
        ),
      );

      expect(() => schema.parse([{ title: "Intro" }])).not.toThrow();
      expect(() =>
        schema.parse([{ title: "Intro", body: [{ type: "text" }] }]),
      ).toThrow();
    });

    it("enforces min and max on an entries field", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "entries",
            label: "Tags",
            name: "tags",
            min: 2,
            max: 4,
            field: field({ type: "text", name: "entry", label: "Entry" }),
          }),
        ),
      );

      expect(() => schema.parse(["tag1"])).toThrow();
      expect(() => schema.parse(["t1", "t2", "t3", "t4", "t5"])).toThrow();
      expect(() => schema.parse(["tag1", "tag2", "tag3"])).not.toThrow();
    });
  });

  describe("required", () => {
    it("rejects an empty string", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "text",
            label: "Title",
            name: "title",
            required: true,
          }),
        ),
      );

      expect(() => schema.parse("")).toThrow();
      expect(() => schema.parse("Valid")).not.toThrow();
    });

    it("enforces a declared minlength on a string field", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "text",
            label: "Username",
            name: "username",
            minlength: 3,
            required: true,
          }),
        ),
      );

      // `minlength=3` should take precedence, not `min(1)`.
      expect(() => schema.parse("ab")).toThrow();
      expect(() => schema.parse("abc")).not.toThrow();
    });

    it("rejects an empty list for a tags field without min", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "tags",
            label: "Tags",
            name: "tags",
            required: true,
          }),
        ),
      );

      expect(() => schema.parse([])).toThrow();
      expect(() => schema.parse(["tag1"])).not.toThrow();
    });

    it("enforces a declared min on an entries field", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "entries",
            label: "Items",
            name: "items",
            min: 2,
            required: true,
            field: field({ type: "text", name: "entry", label: "Entry" }),
          }),
        ),
      );

      // `min=2` should take precedence, not `min(1)`.
      expect(() => schema.parse(["single"])).toThrow();
      expect(() => schema.parse(["item1", "item2"])).not.toThrow();
    });

    it("accepts 0 and false but rejects null for number and toggle fields", () => {
      const numberSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "number",
            label: "Count",
            name: "count",
            required: true,
          }),
        ),
      );
      const toggleSchema = assertSchema(
        fieldToZodSchema(
          field({
            type: "toggle",
            label: "Active",
            name: "active",
            required: true,
          }),
        ),
      );

      // Required numbers/booleans don't get `min(1)`, they just aren't nullable.
      expect(() => numberSchema.parse(0)).not.toThrow();
      expect(() => numberSchema.parse(null)).toThrow();
      expect(() => toggleSchema.parse(false)).not.toThrow();
      expect(() => toggleSchema.parse(null)).toThrow();
    });

    it("rejects null for a select field", () => {
      const toOptions = (values: string[]): KirbyOption[] =>
        values.map((value) => ({
          value,
          text: value,
          disabled: false,
          icon: null,
          info: null,
        }));

      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "select",
            label: "Status",
            name: "status",
            options: toOptions(["draft", "published"]),
            required: true,
          }),
        ),
      );

      expect(() => schema.parse("draft")).not.toThrow();
      expect(() => schema.parse(null)).toThrow();
    });

    it("accepts null for a field that is not required", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "text",
            label: "Description",
            name: "description",
            required: false,
          }),
        ),
      );

      expect(schema.safeParse(null).success).toBe(true);
      expect(() => schema.parse(null)).not.toThrow();
    });
  });

  describe("description", () => {
    it("describes a field with its help and placeholder", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "text",
            label: "Title",
            name: "title",
            help: "Keep it under 60 characters",
            placeholder: "Summer festival",
            required: true,
          }),
        ),
      );

      expect(schema.description).toBe(
        '"Title", single-line plain text without line breaks or formatting\nHelp: Keep it under 60 characters\nPlaceholder: Summer festival',
      );
    });

    it.each([
      ["hex by default", undefined, "a hex color, like #c85028"],
      ["hsl", "hsl", "an HSL color, like hsl(15, 67%, 47%)"],
    ] as const)(
      "asks for the format of a color field: %s",
      (_, format, hint) => {
        const schema = assertSchema(
          fieldToZodSchema(
            field({
              type: "color",
              label: "Accent",
              name: "accent",
              format,
              required: true,
            }),
          ),
        );

        expect(schema.description).toBe(`"Accent", ${hint}`);
      },
    );

    it("names only the link types a link field takes", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "link",
            label: "Order",
            name: "order",
            options: ["url", "page"],
            required: true,
          }),
        ),
      );

      expect(schema.description).toBe(
        '"Order", a link, which must be a URL (https://...) or a page by its UUID (page://...). Any other link is invalid.',
      );
    });

    it("takes any other text in a link field with custom links", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "link",
            label: "Order",
            name: "order",
            options: ["url", "custom"],
            required: true,
          }),
        ),
      );

      expect(schema.description).toBe(
        '"Order", a link, which must be a URL (https://...) or any other text.',
      );
    });

    it("names the option texts of the field inside an entries field", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "entries",
            label: "Roasts",
            name: "roasts",
            required: true,
            field: field({
              type: "select",
              name: "entry",
              options: [{ value: "m9", text: "Light" }] as KirbyOption[],
            }),
          }),
        ),
      );

      expect((schema as ZodArray<ZodType>).element.description).toBe(
        '"Roasts", the value of one of the options\nOptions: m9 (Light)',
      );
    });

    it.each([
      [{ headings: [3, 4] }, "Only these headings: <h3>, <h4>."],
      [
        { headings: [1, 2, 3, 4, 5, 6], nodes: ["bulletList"] },
        "No headings.\nOnly this list type: <ul>.",
      ],
      [{ nodes: false }, "No headings.\nNo lists."],
      [{ marks: false }, "No inline formatting."],
      [
        { marks: ["bold", "italic", "link", "email", "clear"] },
        "Not allowed: <u>, <s>, <code>, <sub>, <sup>.",
      ],
      [
        {
          marks: { bold: true, italic: false },
          nodes: { heading: true, bulletList: {} },
        },
        'Not allowed: <em>, <u>, <s>, <code>, <a href="https://...">, <a href="mailto:...">, <sub>, <sup>.\nOnly this list type: <ul>.',
      ],
      [{ marks: true, nodes: true }, undefined],
    ])("names what %o narrows a writer field to", (props, limits) => {
      const describeWriter = (writerProps: object) =>
        assertSchema(
          fieldToZodSchema(
            field({
              type: "writer",
              label: "Text",
              name: "text",
              required: true,
              ...writerProps,
            }),
          ),
        ).description;

      expect(describeWriter(props)).toBe(
        [describeWriter({}), limits].filter(Boolean).join("\n"),
      );
    });

    it("names the text of options whose value differs from it", () => {
      const describeSelect = (options: Partial<KirbyOption>[]) =>
        assertSchema(
          fieldToZodSchema(
            field({
              type: "select",
              label: "Roast",
              name: "roast",
              options: options as KirbyOption[],
              required: true,
            }),
          ),
        ).description;

      expect(
        describeSelect([
          { value: "m9", text: "Light" },
          { value: "a7", text: "Dark" },
        ]),
      ).toBe(
        '"Roast", the value of one of the options\nOptions: m9 (Light), a7 (Dark)',
      );
      expect(describeSelect([{ value: "light", text: "Light" }])).toBe(
        '"Roast", the value of one of the options',
      );
    });

    it("takes new values in a tags field that accepts all, and names its options", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "tags",
            label: "Notes",
            name: "notes",
            accept: "all",
            options: [{ value: "cocoa", text: "Cocoa" }] as KirbyOption[],
            required: true,
          }),
        ),
      );

      expect(schema.safeParse(["cocoa", "molasses"]).success).toBe(true);
      expect(schema.description).toBe(
        '"Notes", a list of values, of the options where one fits, else new ones\nOptions: cocoa',
      );
    });

    it("takes only the options of a multiselect field that accepts all, as Kirby 5 does", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "multiselect",
            label: "Channels",
            name: "channels",
            accept: "all",
            options: [{ value: "news", text: "News" }] as KirbyOption[],
          }),
        ),
      );

      expect(schema.safeParse(["news"]).success).toBe(true);
      expect(schema.safeParse(["press"]).success).toBe(false);
    });

    it("names the options of a select past the enum limit in its description only", () => {
      const options = Array.from({ length: 51 }, (_, index) => ({
        value: `icon-${index}`,
        text: `icon-${index}`,
      })) as KirbyOption[];
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "select",
            label: "Icon",
            name: "icon",
            options,
            required: true,
          }),
        ),
      );

      expect(schema.safeParse("icon-99").success).toBe(true);
      expect(schema.description).toContain("Options: icon-0, icon-1, ");
    });
  });

  describe("unknown field types", () => {
    it("omits an unknown sub-field from structure rows", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "structure",
            label: "Items",
            name: "items",
            fields: {
              title: field({ type: "text", label: "Title", name: "title" }),
              custom: field({
                type: "fancy-widget",
                label: "Custom",
                name: "custom",
              }),
            },
          }),
        ),
      );

      expect(() => schema.parse([{ title: "Item" }])).not.toThrow();
    });

    it("omits an unknown sub-field from an object field", () => {
      const schema = assertSchema(
        fieldToZodSchema(
          field({
            type: "object",
            label: "Settings",
            name: "settings",
            fields: {
              title: field({ type: "text", label: "Title", name: "title" }),
              custom: field({
                type: "fancy-widget",
                label: "Custom",
                name: "custom",
              }),
            },
          }),
        ),
      );

      expect(() => schema.parse({ title: "Test" })).not.toThrow();
    });

    it("returns undefined for an unknown top-level field", () => {
      const result = fieldToZodSchema(
        field({ type: "fancy-widget", label: "Custom", name: "custom" }),
      );
      expect(result).toBeUndefined();
    });
  });
});
