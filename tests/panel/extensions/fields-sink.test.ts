import type { KirbyBlock } from 'kirby-types'
import type { FieldsSink } from '../../../src/panel/extensions/fields-sink'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createFieldsSink } from '../../../src/panel/extensions/fields-sink'
import { toReferencedJsonSchema } from '../../../src/panel/schemas/json-schema'
import { blocksField, field, objectField, structureField } from '../utils'

vi.mock('../../../src/panel/utils/ai', () => ({
  loadAIModule: () => import('../../../src/assets/ai'),
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: async () => ({ config: {} }),
}))

const body = blocksField('body', {
  text: { text: field({ name: 'text', type: 'text', label: 'Text' }) },
})
const content = ref<Record<string, unknown>>({})
const selectedFieldNames = ref<string[]>([])
const end = vi.fn()
const saves: Record<string, unknown>[] = []
let sink: FieldsSink
let stopWatchingEdits: () => void

beforeEach(() => {
  end.mockClear()
  saves.length = 0
  content.value = { title: 'About', text: '' }
  selectedFieldNames.value = []
  sink = createFieldsSink({
    fields: [
      field({ name: 'title', type: 'text', label: 'Title' }),
      field({ name: 'text', type: 'textarea', label: 'Text' }),
      field({ name: 'price', type: 'number', label: 'Price' }),
      field({ name: 'tags', type: 'tags', label: 'Tags' }),
      body,
      structureField('faq', { body }),
      objectField('seo', {
        metatitle: field({ name: 'metatitle', type: 'text', label: 'Meta Title' }),
        metadescription: field({
          name: 'metadescription',
          type: 'textarea',
          label: 'Meta Description',
        }),
        priority: field({ name: 'priority', type: 'number', label: 'Priority' }),
      }),
    ],
    selectedFieldNames,
    content,
    update: async (values, shouldSave) => {
      content.value = { ...content.value, ...values }
      if (shouldSave) saves.push(values)
    },
  })
  stopWatchingEdits = sink.watchManualEdits!(end)
})

afterEach(() => {
  stopWatchingEdits()
})

/** Runs the sink the way a session does for a run that answers `output`. */
async function run(output: Record<string, unknown>, revisedResult?: unknown) {
  await sink.joinSelectedFields()
  const result = sink.merge!(revisedResult, output)
  await sink.render(result, { isFinal: true })

  return result
}

/** Shows a result the way a session does for a step. */
async function step(result?: unknown) {
  await sink.render(result, { isFinal: true })
}

it('steps a field that joined for a follow-up back to what it held then', async () => {
  selectedFieldNames.value = ['text']
  const result = await run({ text: 'About us' })
  content.value = { ...content.value, title: 'Our story' }
  selectedFieldNames.value = ['title']
  await run({ title: 'Us' }, result)

  await step()

  expect(content.value).toEqual({ title: 'Our story', text: '' })
})

it('takes a field changed by hand out of the session', async () => {
  selectedFieldNames.value = ['title', 'text']
  await run({ title: 'Us', text: 'About us' })

  content.value = { ...content.value, title: 'Mine' }
  await step()

  expect(selectedFieldNames.value).toEqual(['text'])
  expect(content.value).toEqual({ title: 'Mine', text: '' })
})

it('keeps an earlier result off a field that joins again after a change by hand', async () => {
  selectedFieldNames.value = ['title', 'text']
  const result = await run({ title: 'Us', text: 'About us' })
  content.value = { ...content.value, title: 'Mine' }
  selectedFieldNames.value = ['title', 'text']
  await run({ title: 'We', text: '' }, result)
  expect(content.value).toEqual({ title: 'We', text: 'About us' })

  await step(result)

  expect(content.value).toEqual({ title: 'Mine', text: 'About us' })
})

it('ends the session once a change by hand took its last field', async () => {
  selectedFieldNames.value = ['title']
  await run({ title: 'Us' })

  content.value = { ...content.value, title: 'Mine' }

  expect(end).toHaveBeenCalledOnce()
})

it('keeps the session open for a field selected for the next run', async () => {
  selectedFieldNames.value = ['title']
  const result = await run({ title: 'Us' })
  selectedFieldNames.value = ['title', 'text']

  content.value = { ...content.value, title: 'Mine' }
  await run({ text: 'About us' }, result)

  expect(end).not.toHaveBeenCalled()
  expect(content.value).toEqual({ title: 'Mine', text: 'About us' })
})

it('keeps a field as it is for a run that answers it with null or an empty array', async () => {
  content.value = { ...content.value, price: 42, tags: ['kirby'] }
  selectedFieldNames.value = ['price', 'tags']

  await run({ price: null, tags: [] })

  expect(content.value).toMatchObject({ price: 42, tags: ['kirby'] })
})

it('keeps a select past the enum limit as it is for a run that answers outside its options, in an object field too', async () => {
  const options = Array.from({ length: 51 }, (_, index) => ({ value: `icon-${index}` }))
  const icon = field({ name: 'icon', type: 'select', label: 'Icon', options })
  content.value = { ...content.value, icon: 'icon-1', link: { icon: 'icon-2' } }
  selectedFieldNames.value = ['icon', 'link']
  sink = createFieldsSink({
    fields: [icon, objectField('link', { icon })],
    selectedFieldNames,
    content,
    update: async (values) => {
      content.value = { ...content.value, ...values }
    },
  })

  await run({ icon: 'icon-99', link: { icon: 'icon-99' } })

  expect(content.value).toMatchObject({ icon: 'icon-1', link: { icon: 'icon-2' } })
})

it('keeps the sub-fields of an object field that a run answers empty', async () => {
  content.value = {
    ...content.value,
    seo: { metatitle: 'Shop', metadescription: 'Bikes on Main Street', priority: 0.8 },
  }
  selectedFieldNames.value = ['seo']

  await run({ seo: { metatitle: 'Bike Shop', metadescription: '', priority: null } })

  expect(content.value.seo).toEqual({
    metatitle: 'Bike Shop',
    metadescription: 'Bikes on Main Street',
    priority: 0.8,
  })
})

it('keeps an object field as it is for a run that answers all its sub-fields empty', async () => {
  content.value = { ...content.value, seo: [] }
  selectedFieldNames.value = ['seo']

  await run({ seo: { metatitle: '', metadescription: '', priority: null } })

  expect(content.value.seo).toEqual([])
})

it('keeps the sub-fields of an earlier result that a follow-up answers empty', async () => {
  content.value = { ...content.value, seo: { priority: 0.8 } }
  selectedFieldNames.value = ['seo']

  const result = await run({
    seo: { metatitle: 'Bike Shop', metadescription: 'Bikes on Main Street', priority: null },
  })
  await run({ seo: { metatitle: 'Bikes', metadescription: '', priority: null } }, result)

  expect(content.value.seo).toEqual({
    metatitle: 'Bikes',
    metadescription: 'Bikes on Main Street',
    priority: 0.8,
  })
})

it('keeps the sub-fields of an earlier result off an object field that joins again after a change by hand', async () => {
  content.value = { ...content.value, seo: [] }
  selectedFieldNames.value = ['seo']
  const result = await run({
    seo: { metatitle: 'Bike Shop', metadescription: 'Bikes on Main Street', priority: null },
  })
  content.value = { ...content.value, seo: { metatitle: 'Bike Shop', metadescription: 'Mine' } }

  selectedFieldNames.value = ['seo']
  await run({ seo: { metatitle: 'Bikes', metadescription: '', priority: null } }, result)

  expect(content.value.seo).toEqual({ metatitle: 'Bikes', metadescription: 'Mine' })
})

it('saves a final result and no partial one', async () => {
  selectedFieldNames.value = ['title']
  await sink.joinSelectedFields()
  const result = sink.merge!(undefined, { title: 'Us' })

  await sink.render(result, { isFinal: false })
  await sink.render(result, { isFinal: true })

  expect(saves).toEqual([{ title: 'Us' }])
})

it('appends the rows of a structure field to the rows it holds', async () => {
  const storedRow = { body: [{ id: 'stored', type: 'text', content: { text: 'Mine' } }] }
  content.value = { ...content.value, faq: [storedRow] }
  selectedFieldNames.value = ['faq']

  await run({ faq: [{ body: [{ type: 'text', content: { text: 'New' } }] }] })

  const rows = content.value.faq as { body: KirbyBlock[] }[]
  expect(rows).toHaveLength(2)
  expect(rows[0]).toEqual(storedRow)
  expect(rows[1]!.body[0]!.content).toEqual({ text: 'New' })
})

it('replaces the rows of an earlier result in a follow-up and keeps the rows the field held', async () => {
  const storedRow = { body: [{ id: 'stored', type: 'text', content: { text: 'Mine' } }] }
  content.value = { ...content.value, faq: [storedRow] }
  selectedFieldNames.value = ['faq']

  const result = await run({ faq: [{ body: [{ type: 'text', content: { text: 'New' } }] }] })
  await run({ faq: [{ body: [{ type: 'text', content: { text: 'Newer' } }] }] }, result)

  const rows = content.value.faq as { body: KirbyBlock[] }[]
  expect(rows).toHaveLength(2)
  expect(rows[0]).toEqual(storedRow)
  expect(rows[1]!.body[0]!.content).toEqual({ text: 'Newer' })
})

it('gives the blocks in a row of a structure field their IDs', async () => {
  selectedFieldNames.value = ['faq']

  await run({ faq: [{ body: [{ type: 'text', content: { text: 'Hi' } }] }] })

  const [row] = content.value.faq as [{ body: KirbyBlock[] }]
  expect(row.body[0]!.id).toBeTypeOf('string')
})

it('gives the blocks of a field that joins again after a change by hand new IDs', async () => {
  const output = () => ({ body: [{ type: 'text', content: { text: 'Hi' } }] })
  content.value = { ...content.value, body: [] }
  selectedFieldNames.value = ['body']
  const result = await run(output())
  const [generated] = content.value.body as [KirbyBlock]
  content.value = { ...content.value, body: [{ ...generated, content: { text: 'Mine' } }] }
  selectedFieldNames.value = ['body']

  await run(output(), result)

  const blocks = content.value.body as KirbyBlock[]
  expect(new Set(blocks.map((block) => block.id)).size).toBe(2)
})

it('describes a block type once when two selected blocks fields allow it', async () => {
  const text = field({ type: 'text', name: 'text', label: 'Text' })
  const blocksSink = createFieldsSink({
    fields: [blocksField('intro', { note: { text } }), blocksField('outro', { note: { text } })],
    selectedFieldNames: ref(['intro', 'outro']),
    content: ref({ intro: [], outro: [] }),
    update: async () => {},
  })

  const schema = await blocksSink.joinSelectedFields()
  const jsonSchema = JSON.stringify(await toReferencedJsonSchema(schema!).jsonSchema)

  expect(jsonSchema.split('Kirby block: note').length - 1).toBe(1)
})
