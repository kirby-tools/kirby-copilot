import type { FieldsSink } from '../../../src/panel/extensions/fields-sink'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createFieldsSink } from '../../../src/panel/extensions/fields-sink'
import { field } from '../utils'

const content = ref<Record<string, unknown>>({})
const selectedFieldNames = ref<string[]>([])
const end = vi.fn()
let sink: FieldsSink
let stopWatchingEdits: () => void

beforeEach(() => {
  end.mockClear()
  content.value = { title: 'About', text: '' }
  selectedFieldNames.value = []
  sink = createFieldsSink({
    fields: [
      field({ name: 'title', type: 'text', label: 'Title' }),
      field({ name: 'text', type: 'textarea', label: 'Text' }),
    ],
    selectedFieldNames,
    content,
    update: async (values) => {
      content.value = { ...content.value, ...values }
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
