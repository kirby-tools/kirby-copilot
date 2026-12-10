import type { KirbyAnyFieldProps, KirbyFieldsetProps } from 'kirby-types'
import type { z } from 'zod'

/** Fieldset of a blocks or layout field, with the `description` its blueprint gives the block type. */
export type DescribedFieldset = KirbyFieldsetProps & { description?: string | null }

export interface BlockSchemaOptions {
  excludedBlocks?: string[]
}

export interface SchemaContext {
  /** Builds the schema of each block type of a blocks field nested in a block. */
  generateBlockSchemas: (fieldsets: Record<string, DescribedFieldset>) => z.ZodType[]
}

export type SchemaBuilder = (field: KirbyAnyFieldProps, context?: SchemaContext) => z.ZodType
