import type { KirbyBlock, KirbyLayout } from 'kirby-types'
import { describe, expect, it, vi } from 'vitest'
import { createValueNormalizer, getItemSchema } from '../../../src/panel/composables/kirby-content'
import { blocksField, field, layoutField, objectField, structureField } from '../utils'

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

  it.each([
    ['blocks', blocksField('body', { note: { text } })],
    ['layout', layoutField('body', { note: { text } })],
  ])('describes an item of a %s field with the label and help of the field', async (_, target) => {
    const schema = await getItemSchema({ ...target, label: 'Notice', help: 'Two blocks at most.' })

    expect(schema.description).toMatch(/^In "Notice", /)
    expect(schema.description).toContain('Help: Two blocks at most.')
  })
})

describe('createValueNormalizer', () => {
  const text = field({ type: 'text', name: 'text', label: 'Text' })
  const body = blocksField('body', { text: { text } })
  const partial = (): Partial<KirbyBlock>[] => [{ type: 'text' }, { type: 'text' }]

  it('gives the block at a position the same ID in every partial of a run', () => {
    const normalizeValue = createValueNormalizer()

    const first = normalizeValue(body, partial())
    const second = normalizeValue(body, partial())
    const [otherField] = normalizeValue(blocksField('intro', { text: { text } }), partial())

    expect(second.map((block) => block.id)).toEqual(first.map((block) => block.id))
    expect(first[1]!.id).not.toBe(first[0]!.id)
    expect(otherField!.id).not.toBe(first[0]!.id)
  })

  it('gives a layout, its columns, and their blocks the same IDs in every partial of a run', () => {
    const normalizeValue = createValueNormalizer()
    const layout = layoutField('layout', { text: { text } })
    const layouts = () =>
      [{ columns: [{ blocks: [{ type: 'text' }] }, { blocks: [] }] }] as unknown as [KirbyLayout]

    const [first] = normalizeValue(layout, layouts())
    const [second] = normalizeValue(layout, layouts())

    expect(second.id).toBe(first.id)
    expect(second.columns.map((column) => column.id)).toEqual(
      first.columns.map((column) => column.id),
    )
    expect(second.columns[0]!.blocks[0]!.id).toBe(first.columns[0]!.blocks[0]!.id)
    expect(new Set([first.id, ...first.columns.map((column) => column.id)]).size).toBe(3)
  })

  it('starts a new session with new IDs', () => {
    const [first] = createValueNormalizer()(body, partial())
    const [second] = createValueNormalizer()(body, partial())

    expect(second!.id).not.toBe(first!.id)
  })

  it('gives the blocks in a row of a structure field and in an object field their IDs', () => {
    const normalizeValue = createValueNormalizer()

    const rows = normalizeValue(structureField('faq', { body }), [
      { body: partial() },
      { body: partial() },
    ])
    const object = normalizeValue(objectField('teaser', { body }), { body: partial() })

    const blocks = [...rows.flatMap((row) => row.body), ...object.body]
    expect(new Set(blocks.map((block) => block.id)).size).toBe(6)
  })

  it('gives a block the default of a field the schema leaves out', () => {
    const card = blocksField('cards', {
      card: {
        text,
        tone: field({ type: 'select', name: 'tone', default: 'muted' }),
        width: field({ type: 'select', name: 'width', default: 'wide', disabled: true }),
      },
    })

    const [block] = createValueNormalizer()(card, [
      { type: 'card', content: { text: 'Hi', tone: '' } },
    ] as Partial<KirbyBlock>[])

    expect(block!.content).toEqual({ text: 'Hi', tone: '', width: 'wide' })
  })

  it('drops a value outside the options of a select past the enum limit', () => {
    const options = Array.from({ length: 51 }, (_, index) => ({ value: `icon-${index}` }))
    const icon = field({ type: 'select', name: 'icon', options })
    const tags = field({ type: 'multiselect', name: 'tags', options })
    const normalizeValue = createValueNormalizer()

    const [block] = normalizeValue(blocksField('list', { item: { icon, tags } }), [
      { type: 'item', content: { icon: 'icon-99', tags: ['icon-1', 'icon-99'] } },
    ] as Partial<KirbyBlock>[])

    expect(block!.content).toEqual({ icon: '', tags: ['icon-1'] })
    expect(normalizeValue(icon, 'icon-50')).toBe('icon-50')
  })

  it('keeps a new tag of a tags field with accept: all past the enum limit', () => {
    const options = Array.from({ length: 51 }, (_, index) => ({ value: `tag-${index}` }))
    const tags = field({ type: 'tags', name: 'tags', accept: 'all', options })

    expect(createValueNormalizer()(tags, ['tag-1', 'new'])).toEqual(['tag-1', 'new'])
  })

  it('drops an entry outside the options of a select entry field past the enum limit', () => {
    const options = Array.from({ length: 51 }, (_, index) => ({ value: `icon-${index}` }))
    const icons = field({
      type: 'entries',
      name: 'icons',
      field: field({ type: 'select', name: 'icon', options }),
    })

    expect(createValueNormalizer()(icons, ['icon-1', 'icon-99'])).toEqual(['icon-1'])
  })

  it('gives the blocks in a block their IDs', () => {
    const normalizeValue = createValueNormalizer()
    const sections = blocksField('sections', { accordion: { body } })

    const [block] = normalizeValue(sections, [
      { type: 'accordion', content: { body: partial() } },
      // A partial may end before the content of a block.
      { type: 'accordion' },
    ] as Partial<KirbyBlock>[])

    const nestedIds = (block!.content!.body as KirbyBlock[]).map(({ id }) => id)
    expect(new Set([block!.id, ...nestedIds]).size).toBe(3)
  })
})
