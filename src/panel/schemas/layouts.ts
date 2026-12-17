import type { KirbyLayoutFieldProps } from 'kirby-types'
import type { DescribedFieldset } from './types'
import { z } from 'zod'
import { createSchemaContext } from './blocks'
import { describeItem } from './fields'

export function generateKirbyLayoutsSchema(
  field: Pick<KirbyLayoutFieldProps, 'fieldsets'> &
    Partial<Pick<KirbyLayoutFieldProps, 'label' | 'help' | 'layouts'>>,
  context = createSchemaContext(),
) {
  const fieldsets: Record<string, DescribedFieldset> | undefined = field.fieldsets

  if (!fieldsets || Object.keys(fieldsets).length === 0) {
    throw new Error('No fieldsets available for layout schema generation')
  }

  const blockSchemas = context.generateBlockSchemas(fieldsets)

  if (blockSchemas.length === 0) {
    throw new Error('No valid block schemas could be generated from the provided fieldsets')
  }

  const layouts = field.layouts ?? [['1/1']]
  const blockUnion = blockSchemas.length > 1 ? z.union(blockSchemas) : blockSchemas[0]!

  const columnSchema = z
    .object({
      width: z
        .enum(extractLayoutWidths(layouts))
        .describe('The fraction of the row the column takes'),
      blocks: z.array(blockUnion),
    })
    .strict()

  const widthCombinations = layouts.map((layout) => layout.join(' + ')).join(', ')

  return z
    .object({
      columns: z.array(columnSchema).min(1),
    })
    .strict()
    .describe(
      describeItem(
        field,
        `a row of columns. Their widths, in order, must be one of these combinations: ${widthCombinations}. Content that fits none takes several rows or shares a column.`,
      ),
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
