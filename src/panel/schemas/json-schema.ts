import type { JSONSchema7 } from '@ai-sdk/provider'
import type { z } from 'zod'
import { jsonSchema, zodSchema } from 'ai'

/**
 * Converts a schema to a JSON schema that holds a recurring part, such as a
 * block type several blocks fields allow, once and references it.
 *
 * @remarks
 * The AI SDK inlines a recurring part each time it recurs and asks zod for
 * draft-07, which keeps the referenced parts in `definitions`. Gemini resolves
 * references into `$defs` only and ignores the schema behind any other.
 *
 * Gemini expands the references again, so they don't keep a schema under its
 * "too many states" limit.
 */
export function toReferencedJsonSchema<T>(schema: z.ZodType<T>) {
  const referencedSchema = zodSchema(schema, { useReferences: true })

  return jsonSchema<T>(
    async () => moveDefinitionsToDefs((await referencedSchema.jsonSchema) as JSONSchema7),
    { validate: referencedSchema.validate },
  )
}

function moveDefinitionsToDefs({ definitions, ...rootSchema }: JSONSchema7): JSONSchema7 {
  const rewriteReferences = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(rewriteReferences)
    if (node === null || typeof node !== 'object') return node

    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [
        key,
        key === '$ref' && typeof value === 'string'
          ? value.replace(/^#\/definitions\//, '#/$defs/')
          : rewriteReferences(value),
      ]),
    )
  }

  return rewriteReferences(
    definitions ? { ...rootSchema, $defs: definitions } : rootSchema,
  ) as JSONSchema7
}
