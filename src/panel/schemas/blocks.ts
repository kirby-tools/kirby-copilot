import type { KirbyBlocksFieldProps } from 'kirby-types'
import type { BlockSchemaOptions, DescribedFieldset, SchemaContext } from './types'
import { z } from 'zod'
import { EXCLUDED_FIELD_TYPES } from '../constants'
import { fieldToZodSchema } from './fields'

/** Builds the block schemas of a blocks or layout field's fieldsets, leaving out each type no field is left of. */
export function generateBlockSchemas(
  fieldsets: Record<string, DescribedFieldset>,
  { excludedBlocks = [] }: BlockSchemaOptions = {},
) {
  const toBlockSchemas = (
    blockFieldsets: Record<string, DescribedFieldset>,
    context?: SchemaContext,
  ) =>
    // A custom field type mapped to `blocks` carries no fieldsets.
    Object.values(blockFieldsets ?? {})
      // Kirby disables a block type that is not translatable in the content language.
      .filter((fieldset) => !fieldset.disabled && !excludedBlocks.includes(fieldset.type))
      .map((fieldset) => generateBlockSchema(fieldset, context))
      .filter((schema) => schema != null)

  return toBlockSchemas(fieldsets, {
    // A nested block gets no context: that prevents infinite recursion
    // (self-referential blocks) and keeps the JSON schema small for AI
    // structured output.
    generateBlockSchemas: (nestedFieldsets) => toBlockSchemas(nestedFieldsets),
  })
}

export function generateKirbyBlocksSchema(
  field: Pick<KirbyBlocksFieldProps, 'fieldsets'>,
  options?: BlockSchemaOptions,
) {
  const fieldsets: Record<string, DescribedFieldset> | undefined = field.fieldsets

  if (!fieldsets || typeof fieldsets !== 'object' || Object.keys(fieldsets).length === 0) {
    throw new Error('Invalid fieldsets configuration')
  }

  const blockSchemas = generateBlockSchemas(fieldsets, options)

  if (blockSchemas.length === 0) {
    throw new Error('No valid block schemas could be generated from the provided fieldsets')
  }

  return z.union(blockSchemas).describe('Union of all Kirby block types')
}

function generateBlockSchema(fieldset: DescribedFieldset, context?: SchemaContext) {
  const { name, type, description } = fieldset
  const contentSchema: Record<string, z.ZodType> = {}

  for (const tab of Object.values(fieldset.tabs)) {
    for (const field of Object.values(tab.fields)) {
      if (field.saveable === false || field.disabled || field.hidden) continue
      if (EXCLUDED_FIELD_TYPES.has(field.type)) continue

      const fieldSchema = fieldToZodSchema(field, context)
      if (fieldSchema) contentSchema[field.name] = fieldSchema
    }
  }

  if (Object.keys(contentSchema).length === 0) {
    return
  }

  const schemaDescription = description
    ? `Kirby block: ${name}. ${description}`
    : `Kirby block: ${name}`

  return z
    .object({
      type: z.literal(type),
      content: z.object(contentSchema).strict(),
    })
    .strict()
    .describe(schemaDescription)
}
