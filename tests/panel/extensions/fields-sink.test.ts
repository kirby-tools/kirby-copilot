import type { KirbyBlock } from 'kirby-types'
import type { FieldsSink } from '../../../src/panel/extensions/fields-sink'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createFieldsSink } from '../../../src/panel/extensions/fields-sink'
import { toReferencedJsonSchema } from '../../../src/panel/schemas/json-schema'
import { blocksField, field, structureField } from '../utils'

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

it('saves a final result and no partial one', async () => {
  selectedFieldNames.value = ['title']
  await sink.joinSelectedFields()
  const result = sink.merge!(undefined, { title: 'Us' })

  await sink.render(result, { isFinal: false })
  await sink.render(result, { isFinal: true })

  expect(saves).toEqual([{ title: 'Us' }])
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
