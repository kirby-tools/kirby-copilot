import type {
  KirbyBlock,
  KirbyBlocksFieldProps,
  KirbyEntriesFieldProps,
  KirbyFieldProps,
  KirbyFieldsetProps,
  KirbyLayout,
  KirbyLayoutFieldProps,
  KirbyObjectFieldProps,
  KirbyStructureFieldProps,
} from 'kirby-types'
import type { SchemaContext } from '../schemas/types'
import { loadAIModule } from '../utils/ai'
import {
  isGeneratedField,
  isOptionsField,
  isWithinEnumLimit,
  resolveOptionValues,
  takesNewValues,
} from '../utils/fields'
import { usePluginContext } from './plugin'

export async function createConfiguredSchemaContext() {
  const { createSchemaContext } = await loadAIModule()
  const { excludedBlocks } = (await usePluginContext()).config

  // The option reaches the Panel as the site config holds it.
  return createSchemaContext({
    excludedBlocks: Array.isArray(excludedBlocks) ? excludedBlocks : [],
  })
}

export async function getItemSchema(
  field: KirbyBlocksFieldProps | KirbyLayoutFieldProps,
  context?: SchemaContext,
) {
  const { generateKirbyBlocksSchema, generateKirbyLayoutsSchema } = await loadAIModule()
  context ??= await createConfiguredSchemaContext()

  return field.type === 'layout'
    ? generateKirbyLayoutsSchema(field, context)
    : generateKirbyBlocksSchema(field, context)
}

/**
 * Creates the normalizer of a session, which gives every generated block and
 * layout of a field value the ID Kirby tells them apart by. Each streamed
 * partial repeats the items of the one before, and a new ID per partial makes
 * Kirby mount every block anew.
 */
export function createValueNormalizer() {
  const ids = new Map<string, string>()

  function stableId(path: string) {
    let id = ids.get(path)
    if (!id) ids.set(path, (id = crypto.randomUUID()))
    return id
  }

  function normalizeBlock(
    block: Partial<KirbyBlock>,
    path: string,
    fieldsets: Record<string, KirbyFieldsetProps>,
  ) {
    block.isHidden ??= false
    block.id ??= stableId(path)

    for (const tab of Object.values(fieldsets[block.type!]?.tabs ?? {})) {
      for (const field of Object.values(tab.fields)) {
        // A block the editor adds starts with these defaults too. A picker's
        // default comes in a shape only Kirby resolves.
        if (
          block.content &&
          field.saveable !== false &&
          !isGeneratedField(field) &&
          field.default != null &&
          typeof field.default !== 'object'
        ) {
          block.content[field.name] ??= field.default
        }

        if (block.content && field.name in block.content) {
          block.content[field.name] = normalizeValue(
            field,
            block.content[field.name],
            `${path}/${field.name}`,
          )
        }
      }
    }

    return block as KirbyBlock
  }

  function normalizeLayout(
    layout: Partial<KirbyLayout>,
    path: string,
    fieldsets: Record<string, KirbyFieldsetProps>,
  ) {
    layout.id ??= stableId(path)
    layout.attrs ??= []
    layout.columns = (layout.columns ?? []).map((column, columnIndex) => {
      const columnPath = `${path}/${columnIndex}`
      column.id ??= stableId(columnPath)
      column.width ??= '1/1'
      column.blocks = (column.blocks ?? []).map((block, blockIndex) =>
        normalizeBlock(block, `${columnPath}/${blockIndex}`, fieldsets),
      )
      return column
    })
  }

  function normalizeFields(
    fields: Record<string, KirbyFieldProps>,
    content: Record<string, unknown>,
    path: string,
  ) {
    for (const [name, field] of Object.entries(fields)) {
      if (name in content) content[name] = normalizeValue(field, content[name], `${path}/${name}`)
    }
  }

  function normalizeValue<T>(field: KirbyFieldProps, value: T, path = field.name): T {
    if (value == null) return value

    if (field.type === 'blocks' || field.type === 'layout') {
      // A custom field type mapped to `blocks` carries no fieldsets.
      const { fieldsets = {} } = field as KirbyBlocksFieldProps | KirbyLayoutFieldProps

      for (const [index, item] of (value as unknown[]).entries()) {
        if (field.type === 'layout') {
          normalizeLayout(item as Partial<KirbyLayout>, `${path}/${index}`, fieldsets)
        } else {
          normalizeBlock(item as Partial<KirbyBlock>, `${path}/${index}`, fieldsets)
        }
      }

      return value
    }

    const { fields } = field as KirbyStructureFieldProps | KirbyObjectFieldProps
    if (!fields) return dropUnknownOptions(field, value)

    if (field.type === 'structure') {
      for (const [index, row] of (value as Record<string, unknown>[]).entries()) {
        normalizeFields(fields, row, `${path}/${index}`)
      }
    } else if (field.type === 'object') {
      normalizeFields(fields, value as Record<string, unknown>, path)
    }

    return value
  }

  return normalizeValue
}

/**
 * A field past `MAX_ENUM_OPTIONS` options names them in its schema's
 * description only, so nothing holds the model to them.
 */
function dropUnknownOptions<T>(field: KirbyFieldProps, value: T): T {
  const optionsField = field.type === 'entries' ? (field as KirbyEntriesFieldProps).field : field

  if (
    !isOptionsField(optionsField) ||
    takesNewValues(optionsField) ||
    isWithinEnumLimit(optionsField)
  ) {
    return value
  }

  const optionValues = new Set(resolveOptionValues(optionsField))

  return (
    Array.isArray(value)
      ? value.filter((item) => optionValues.has(String(item)))
      : optionValues.has(String(value))
        ? value
        : ''
  ) as T
}
