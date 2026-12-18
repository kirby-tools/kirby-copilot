import type { KirbyAnyFieldProps, KirbyFieldsetProps } from 'kirby-types'
import type { z } from 'zod'

/** Fieldset of a blocks or layout field, with the `description` and the `copilot` option of its blueprint. */
export type DescribedFieldset = KirbyFieldsetProps & {
  description?: string | null
  copilot?: unknown
}

export interface BlockSchemaOptions {
  excludedBlocks?: string[]
}

export interface SchemaContext {
  generateBlockSchemas: (fieldsets: Record<string, DescribedFieldset>) => z.ZodType[]
}

export type SchemaBuilder = (
  field: KirbyAnyFieldProps,
  context?: SchemaContext,
) => z.ZodType | undefined
