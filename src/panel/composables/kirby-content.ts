import type {
  KirbyBlock,
  KirbyBlocksFieldProps,
  KirbyLayout,
  KirbyLayoutFieldProps,
} from 'kirby-types'
import { loadAIModule } from '../utils/ai'
import { usePluginContext } from './plugin'

export async function getItemSchema(field: KirbyBlocksFieldProps | KirbyLayoutFieldProps) {
  const { generateKirbyBlocksSchema, generateKirbyLayoutsSchema } = await loadAIModule()
  const { excludedBlocks } = (await usePluginContext()).config
  // The option reaches the Panel as the site config holds it.
  const options = { excludedBlocks: Array.isArray(excludedBlocks) ? excludedBlocks : [] }

  return field.type === 'layout'
    ? generateKirbyLayoutsSchema(field, options)
    : generateKirbyBlocksSchema(field, options)
}

/**
 * Creates the normalizer of one generation run. Each streamed partial repeats
 * the items of the one before, and a new ID per partial makes Kirby mount
 * every block anew.
 */
export function createItemNormalizer() {
  const ids = new Map<string, string>()

  function stableId(path: string) {
    let id = ids.get(path)
    if (!id) ids.set(path, (id = crypto.randomUUID()))
    return id
  }

  function normalizeBlock(block: Partial<KirbyBlock>, path: string) {
    block.isHidden ??= false
    block.id ??= stableId(path)
    return block as KirbyBlock
  }

  function normalizeLayout(layout: Partial<KirbyLayout>, path: string) {
    layout.id ??= stableId(path)
    layout.attrs ??= []
    layout.columns = (layout.columns ?? []).map((column, columnIndex) => {
      const columnPath = `${path}/${columnIndex}`
      column.id ??= stableId(columnPath)
      column.width ??= '1/1'
      column.blocks = (column.blocks ?? []).map((block, blockIndex) =>
        normalizeBlock(block, `${columnPath}/${blockIndex}`),
      )
      return column
    })

    return layout as KirbyLayout
  }

  return (type: 'blocks' | 'layout', items: unknown[], path: string) =>
    items.map((item, index) =>
      type === 'layout'
        ? normalizeLayout(item as Partial<KirbyLayout>, `${path}/${index}`)
        : normalizeBlock(item as Partial<KirbyBlock>, `${path}/${index}`),
    )
}
