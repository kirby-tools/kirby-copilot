import type { KirbyLayout } from 'kirby-types'
import { describe, expect, it, vi } from 'vitest'
import { createItemNormalizer, getItemSchema } from '../../../src/panel/composables/kirby-content'
import { blocksField, field } from '../utils'

vi.mock('../../../src/panel/utils/ai', () => ({
  loadAIModule: () => import('../../../src/assets/ai'),
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: async () => ({ config: { excludedBlocks: ['heading'] } }),
}))

describe('getItemSchema', () => {
  const text = field({ type: 'text', name: 'text', label: 'Text' })

  it('leaves the block types the plugin config excludes out of the schema', async () => {
    const schema = await getItemSchema(blocksField('body', { note: { text }, heading: { text } }))

    expect(() => schema.parse({ type: 'heading', content: { text: 'Hi' } })).toThrow()
    expect(() => schema.parse({ type: 'note', content: { text: 'Hi' } })).not.toThrow()
  })
})

describe('createItemNormalizer', () => {
  it('gives the block at a position the same ID in every partial of a run', () => {
    const normalizeItems = createItemNormalizer()
    const partial = () => [{ type: 'text' }, { type: 'text' }]

    const first = normalizeItems('blocks', partial(), 'text')
    const second = normalizeItems('blocks', partial(), 'text')
    const [otherField] = normalizeItems('blocks', partial(), 'intro')

    expect(second.map((block) => block.id)).toEqual(first.map((block) => block.id))
    expect(first[1]!.id).not.toBe(first[0]!.id)
    expect(otherField!.id).not.toBe(first[0]!.id)
  })

  it('gives a layout, its columns, and their blocks the same IDs in every partial of a run', () => {
    const normalizeItems = createItemNormalizer()
    const partial = () => [{ columns: [{ blocks: [{ type: 'text' }] }, { blocks: [] }] }]

    const [first] = normalizeItems('layout', partial(), 'layout') as [KirbyLayout]
    const [second] = normalizeItems('layout', partial(), 'layout') as [KirbyLayout]

    expect(second.id).toBe(first.id)
    expect(second.columns.map((column) => column.id)).toEqual(
      first.columns.map((column) => column.id),
    )
    expect(second.columns[0]!.blocks[0]!.id).toBe(first.columns[0]!.blocks[0]!.id)
    expect(new Set([first.id, ...first.columns.map((column) => column.id)]).size).toBe(3)
  })

  it('starts a new run with new IDs', () => {
    const [first] = createItemNormalizer()('blocks', [{}], 'text')
    const [second] = createItemNormalizer()('blocks', [{}], 'text')

    expect(second!.id).not.toBe(first!.id)
  })
})
