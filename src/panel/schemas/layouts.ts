import type { KirbyLayoutFieldProps } from 'kirby-types'
import type { BlockSchemaOptions, DescribedFieldset } from './types'
import { z } from 'zod'
import fieldHints from '../../field-hints.json'
import { generateBlockSchemas } from './blocks'

export function generateKirbyLayoutsSchema(
  field: Pick<KirbyLayoutFieldProps, 'fieldsets'> & Partial<Pick<KirbyLayoutFieldProps, 'layouts'>>,
  options?: BlockSchemaOptions,
) {
  const fieldsets: Record<string, DescribedFieldset> | undefined = field.fieldsets

  if (!fieldsets || Object.keys(fieldsets).length === 0) {
    throw new Error('No fieldsets available for layout schema generation')
  }

  const blockSchemas = generateBlockSchemas(fieldsets, options)

  if (blockSchemas.length === 0) {
    throw new Error('No valid block schemas could be generated from the provided fieldsets')
  }

  const layouts = field.layouts ?? [['1/1']]
  const blockUnion = blockSchemas.length > 1 ? z.union(blockSchemas) : blockSchemas[0]!

  const columnSchema = z
    .object({
      width: z
        .enum(extractLayoutWidths(layouts))
        .describe(`Column width fraction to use, e.g. "1/2"`),
      blocks: z.array(blockUnion).describe('Array of blocks contained in this column'),
    })
    .strict()

  const layoutCombinations = layouts.map((layout) => `"${layout}"`).join(', ')

  return z
    .object({
      columns: z.array(columnSchema).min(1).describe('Array of columns in this layout'),
    })
    .strict()
    .describe(
      `${fieldHints.layout}. Available layout combinations: ${layoutCombinations}. Use these exact column width combinations when creating layouts.`,
    )
}

function extractLayoutWidths(layouts: KirbyLayoutFieldProps['layouts']) {
  const widths = new Set<string>()

  for (const layout of layouts) {
    for (const width of layout) {
      if (typeof width === 'string' && width.trim()) {
        widths.add(width)
      }
    }
  }

  return [...widths]
}
