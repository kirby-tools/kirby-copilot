import type { KirbyBlocksFieldProps } from 'kirby-types'
import type { BlockSchemaOptions, DescribedFieldset, SchemaContext } from './types'
import { z } from 'zod'
import { isGeneratedField, isWithheldFromGenerations } from '../utils/fields'
import { describeItem, fieldToZodSchema } from './fields'

/**
 * Creates the context that gives each block type definition one schema, shared
 * at any depth, so the JSON schema converted with references holds each type
 * once instead of once per blocks field.
 */
export function createSchemaContext({ excludedBlocks = [] }: BlockSchemaOptions = {}) {
  // A blueprint can redefine a block type for one blocks field, so the whole
  // definition is the key, not the type.
  const blockSchemas = new Map<string, z.ZodType | undefined>()

  const context: SchemaContext = {
    generateBlockSchemas: (fieldsets) =>
      // A custom field type mapped to `blocks` carries no fieldsets.
      Object.values(fieldsets ?? {})
        // Kirby disables a block type that is not translatable in the content language.
        .filter(
          (fieldset) =>
            !fieldset.disabled &&
            !isWithheldFromGenerations(fieldset.copilot) &&
            !excludedBlocks.includes(fieldset.type),
        )
        .map((fieldset) => {
          const key = JSON.stringify(fieldset)
          if (!blockSchemas.has(key)) blockSchemas.set(key, generateBlockSchema(fieldset, context))
          return blockSchemas.get(key)
        })
        .filter((schema) => schema != null),
  }

  return context
}

export function generateKirbyBlocksSchema(
  field: Pick<KirbyBlocksFieldProps, 'fieldsets'> &
    Partial<Pick<KirbyBlocksFieldProps, 'label' | 'help'>>,
  context = createSchemaContext(),
) {
  const fieldsets: Record<string, DescribedFieldset> | undefined = field.fieldsets

  if (!fieldsets || typeof fieldsets !== 'object' || Object.keys(fieldsets).length === 0) {
    throw new Error('Invalid fieldsets configuration')
  }

  const blockSchemas = context.generateBlockSchemas(fieldsets)

  if (blockSchemas.length === 0) {
    throw new Error('No valid block schemas could be generated from the provided fieldsets')
  }

  return z.union(blockSchemas).describe(describeItem(field, 'a block'))
}

function generateBlockSchema(fieldset: DescribedFieldset, context: SchemaContext) {
  const { name, type, description } = fieldset
  const contentSchema: Record<string, z.ZodType> = {}

  for (const tab of Object.values(fieldset.tabs)) {
    for (const field of Object.values(tab.fields)) {
      if (!isGeneratedField(field)) continue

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
