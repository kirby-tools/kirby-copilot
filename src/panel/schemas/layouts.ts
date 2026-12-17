import type { KirbyLayoutFieldProps } from "kirby-types";
import type { KirbyFieldset } from "../types";
import type { SchemaContext } from "./types";
import { z } from "zod";
import { generateBlockSchema } from "./blocks";
import { describeItem } from "./fields";

export function generateKirbyLayoutsSchema(
  fieldsets: KirbyFieldset[],
  fieldConfig: Partial<KirbyLayoutFieldProps> = {},
  /** Every type a nested blocks field may allow. */
  nestedFieldsets = fieldsets,
) {
  if (!fieldsets || fieldsets.length === 0) {
    throw new Error("No fieldsets available for layout schema generation");
  }

  const layouts = fieldConfig.layouts ?? [["1/1"]];
  const layoutWidths = extractLayoutWidths(layouts);

  const context: SchemaContext = {
    fieldsets: nestedFieldsets,
    // Context is omitted to prevent infinite recursion (self-referential blocks)
    // and to keep the generated JSON schema small for AI structured output.
    generateBlockSchema: (fieldset) => generateBlockSchema(fieldset),
  };

  const layoutSchema = generateLayoutSchema(fieldsets, layoutWidths, context);

  const widthCombinations = layouts
    .map((layout) => layout.join(" + "))
    .join(", ");

  return layoutSchema.describe(
    describeItem(
      fieldConfig,
      `a row of columns. Their widths, in order, must be one of these combinations: ${widthCombinations}`,
    ),
  );
}

function extractLayoutWidths(layouts: KirbyLayoutFieldProps["layouts"]) {
  const widths = new Set<string>();

  for (const layout of layouts) {
    for (const width of layout) {
      if (typeof width === "string" && width.trim()) {
        widths.add(width);
      }
    }
  }

  return [...widths];
}

function generateLayoutSchema(
  fieldsets: KirbyFieldset[],
  layoutWidths: string[],
  context: SchemaContext,
) {
  const columnSchema = generateLayoutColumnSchema(
    fieldsets,
    layoutWidths,
    context,
  );

  return z
    .object({
      columns: z.array(columnSchema).min(1),
    })
    .strict();
}

function generateLayoutColumnSchema(
  fieldsets: KirbyFieldset[],
  layoutWidths: string[],
  context: SchemaContext,
) {
  const blockSchemas = fieldsets
    .map((fieldset) => generateBlockSchema(fieldset, context))
    .filter((schema) => schema != null);

  const blockUnion =
    blockSchemas.length > 1 ? z.union(blockSchemas) : blockSchemas[0]!;

  return z
    .object({
      width: z
        .enum(layoutWidths)
        .describe("The fraction of the row the column takes"),
      blocks: z.array(blockUnion),
    })
    .strict();
}
