import type {
  KirbyAnyFieldProps,
  KirbyBlocksFieldProps,
  KirbyFieldProps,
  KirbyLayoutFieldProps,
  KirbyObjectFieldProps,
  KirbyStructureFieldProps,
} from 'kirby-types'
import type { z } from 'zod'
import type { DescribedFieldset } from '../../src/panel/schemas/types'
import { expect } from 'vitest'

export function assertSchema(schema: z.ZodType | undefined): z.ZodType {
  expect(schema).toBeDefined()
  return schema!
}

/**
 * Creates a field definition with sensible defaults.
 */
export function field<T extends Partial<KirbyAnyFieldProps>>(
  partial: T & { type: string; name: string },
): KirbyFieldProps {
  return {
    autofocus: false,
    disabled: false,
    hidden: false,
    required: false,
    saveable: true,
    translate: true,
    width: '1/1',
    ...partial,
  } as KirbyFieldProps
}

export function structureField(
  name: string,
  fields: Record<string, KirbyFieldProps>,
): KirbyStructureFieldProps {
  return field({
    type: 'structure',
    name,
    fields,
  }) as unknown as KirbyStructureFieldProps
}

export function objectField(
  name: string,
  fields: Record<string, KirbyFieldProps>,
): KirbyObjectFieldProps {
  return field({
    type: 'object',
    name,
    fields,
  }) as unknown as KirbyObjectFieldProps
}

export function blocksField(
  name: string,
  blockTypes: Record<string, Record<string, KirbyFieldProps>>,
): KirbyBlocksFieldProps {
  return field({
    type: 'blocks',
    name,
    ...withBlockTypes(blockTypes),
  }) as unknown as KirbyBlocksFieldProps
}

export function layoutField(
  name: string,
  blockTypes: Record<string, Record<string, KirbyFieldProps>>,
  settingsTabs?: Record<string, Record<string, KirbyFieldProps>>,
): KirbyLayoutFieldProps {
  const settings = settingsTabs
    ? {
        tabs: Object.fromEntries(
          Object.entries(settingsTabs).map(([tab, fields]) => [tab, { name: tab, fields }]),
        ),
      }
    : undefined

  return field({
    type: 'layout',
    name,
    ...withBlockTypes(blockTypes),
    settings,
  }) as unknown as KirbyLayoutFieldProps
}

export function fieldset({
  fields = {},
  ...partial
}: Partial<DescribedFieldset> &
  Pick<DescribedFieldset, 'type' | 'name'> & {
    fields?: Record<string, KirbyFieldProps>
  }): DescribedFieldset {
  return {
    tabs: { content: { fields } },
    ...partial,
  } as DescribedFieldset
}

export function withFieldsets(fieldsets: DescribedFieldset[]) {
  return {
    fieldsets: Object.fromEntries(fieldsets.map((fieldset) => [fieldset.type, fieldset])),
  }
}

function withBlockTypes(blockTypes: Record<string, Record<string, KirbyFieldProps>>) {
  return withFieldsets(
    Object.entries(blockTypes).map(([type, fields]) => fieldset({ type, name: type, fields })),
  )
}
