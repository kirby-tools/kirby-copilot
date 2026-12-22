import type {
  KirbyBlock,
  KirbyBlocksFieldProps,
  KirbyFieldProps,
  KirbyLayout,
  KirbyLayoutFieldProps,
  KirbyObjectFieldProps,
  KirbyStructureFieldProps,
} from 'kirby-types'
import { useContent, usePanel } from 'kirbyuse'
import { isObject } from 'utilful'
import { isReadableField, tabFields } from './fields'

export function createContentContext(): Record<string, string> {
  const panel = usePanel()
  const { currentContent } = useContent()
  const context = {
    ...currentContent.value,
    // Kirby's preview view titles itself "… | Preview"; files and users
    // usually lack a content title.
    title: currentContent.value.title || panel.view.title,
  }

  return Object.fromEntries(
    Object.entries(context).map(([key, value]) => [
      key,
      Array.isArray(value) || isObject(value)
        ? JSON.stringify(isBlocksArray(value) ? normalizeBlocks(value) : value, undefined, 2)
        : String(value),
    ]),
  )
}

/**
 * Shapes a fetched reference page into a compact record for the
 * `<reference_page>` block that the AI resolver appends to the user prompt.
 *
 * @remarks
 * Drops `null` and empty-string fields so the model isn't distracted by
 * blueprint keys the editor never filled in, and normalizes Kirby blocks
 * arrays by stripping internal metadata (`id`, `isHidden`).
 */
export function createReferencePageContent({
  title,
  content,
}: {
  title: string
  content: Record<string, unknown>
}) {
  return Object.fromEntries([
    ['title', title],
    ...Object.entries(content)
      .filter(([, value]) => value != null && value !== '')
      .map(([key, value]) => [key, isBlocksArray(value) ? normalizeBlocks(value) : value]),
  ])
}

/**
 * A stored block goes along whatever its block type, since `copilot.generate`
 * on a block type keeps a run from writing such a block, not from reading it.
 */
export function createViewContent(fields: KirbyFieldProps[], content: Record<string, unknown>) {
  const values = readFields(fields, content)

  return hasContent(content.title) ? { title: content.title, ...values } : values
}

function isBlocksArray(value: unknown): value is KirbyBlock[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (item): item is KirbyBlock =>
        isObject(item) && 'id' in item && 'type' in item && 'isHidden' in item && 'content' in item,
    )
  )
}

function normalizeBlocks(blocks: KirbyBlock[]): Omit<KirbyBlock, 'id' | 'isHidden'>[] {
  return blocks.map(({ id, isHidden, ...rest }) => rest)
}

function readFields(fields: KirbyFieldProps[], values: Record<string, unknown>) {
  const content: Record<string, unknown> = {}

  for (const field of fields) {
    if (!isReadableField(field)) continue

    const value = readValue(field, values[field.name])
    if (hasContent(value)) content[field.name] = value
  }

  return content
}

function readValue(field: KirbyFieldProps, value: unknown): unknown {
  // A plugin's field type that Kirby maps to a nesting type carries no
  // definitions, so its value goes along as stored.
  const { fields } = field as Partial<KirbyStructureFieldProps | KirbyObjectFieldProps>

  // An empty object field holds an empty array.
  if (field.type === 'object') {
    return fields && isObject(value) ? readFields(Object.values(fields), value) : value
  }

  if (!Array.isArray(value)) return value

  switch (field.type) {
    case 'structure':
      return fields
        ? (value as Record<string, unknown>[])
            .map((row) => readFields(Object.values(fields), row))
            .filter(hasContent)
        : value
    case 'blocks':
      return readBlocks(field as Partial<KirbyBlocksFieldProps>, value)
    case 'layout':
      return (value as KirbyLayout[]).map((row) =>
        readLayoutRow(field as Partial<KirbyLayoutFieldProps>, row),
      )
    default:
      return value
  }
}

function readBlocks(
  { fieldsets = {} }: Partial<KirbyBlocksFieldProps | KirbyLayoutFieldProps>,
  blocks: KirbyBlock[],
) {
  return blocks.map((block) => {
    const tabs = fieldsets[block.type]?.tabs
    // The field may no longer offer the type of a stored block.
    const content = tabs ? readFields(Object.values(tabFields(tabs)), block.content) : block.content

    return {
      type: block.type,
      ...(hasContent(content) && { content }),
      ...(block.isHidden && { isHidden: true }),
    }
  })
}

function readLayoutRow(field: Partial<KirbyLayoutFieldProps>, row: KirbyLayout) {
  const attrs = isObject(row.attrs)
    ? readFields(Object.values(tabFields(field.settings?.tabs)), row.attrs)
    : {}
  const columns = row.columns.map((column) => {
    const blocks = readBlocks(field, column.blocks)

    return blocks.length > 0 ? { width: column.width, blocks } : { width: column.width }
  })

  return hasContent(attrs) ? { attrs, columns } : { columns }
}

function hasContent(value: unknown) {
  return !(
    value == null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0) ||
    (isObject(value) && Object.keys(value).length === 0)
  )
}
