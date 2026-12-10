// @vitest-environment happy-dom
import type { MockLanguageModelV4 } from 'ai/test'
import type { ComposerRequest } from '../../../src/panel/composables'
import { mount, shallowMount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import ViewButtonBody from '../../../src/panel/components/Ui/ViewButtonBody.vue'
import ViewButton from '../../../src/panel/components/ViewButton.vue'
import { activeSession } from '../../../src/panel/composables'
import { PLUGIN_BUTTON_OPTIONS_API_ROUTE } from '../../../src/panel/constants'
import { createAnswerModel } from '../helpers/mock-model'
import { field } from '../utils'

// Kirby 6's `k-button` sets `inheritAttrs: false` and passes no listener but
// `click` on to its element.
const KButton = defineComponent({
  inheritAttrs: false,
  emits: ['click'],
  setup(_, { emit }) {
    return () => h('button', { onClick: () => emit('click') })
  },
})

const content = ref<Record<string, unknown>>({})
const model = vi.hoisted(() => ({ current: undefined as unknown }))
const openComposer = vi.hoisted(() => vi.fn())

const panel = {
  isLoading: false,
  api: { get: vi.fn() },
  t: (key: string) => key,
  view: { title: 'About', path: 'pages/about/preview/changes' },
  language: { code: null, name: null },
  notification: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  events: { on: vi.fn(), off: vi.fn() },
}
const { api } = panel

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...(await importOriginal<typeof import('kirbyuse')>()),
    ...baseKirbyuseMock(),
    useContent: () => ({
      currentContent: content,
      isEditable: ref(true),
      modelPath: ref('pages/about'),
      update: async (values: Record<string, unknown>) => {
        content.value = { ...content.value, ...values }
      },
    }),
    usePanel: () => panel,
  }
})

vi.mock('../../../src/panel/composables', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/panel/composables')>()),
  ensurePlaygroundApiKey: () => true,
  openComposer,
  useModelFields: () => ({
    getModelFields: async () => [
      field({ name: 'title', type: 'text', label: 'Title' }),
      field({ name: 'text', type: 'textarea', label: 'Text' }),
    ],
  }),
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: async () => ({
    config: { provider: 'openai', providers: { openai: { model: 'test', hasApiKey: true } } },
  }),
}))

vi.mock('../../../src/panel/utils/ai', () => ({
  loadAISDK: async () => ({
    ...(await import('ai')),
    createOpenAI: () => ({ languageModel: () => model.current }),
  }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  activeSession.value?.end()
  content.value = { title: 'About', text: '' }
})

async function clickButton(props: Record<string, unknown> = {}) {
  const wrapper = shallowMount(ViewButton, { props })
  wrapper.findComponent(ViewButtonBody).vm.$emit('click')
  await vi.waitFor(() => expect(openComposer).toHaveBeenCalled())
  return openComposer.mock.calls[0]![0] as ComposerRequest
}

/** Starts the session the way the composer does with the first prompt. */
async function startSessionFor(fieldNames: string[], ...answers: object[]) {
  const fieldModel = createAnswerModel(...answers.map((answer) => JSON.stringify(answer)))
  model.current = fieldModel
  const request = await clickButton()
  const selectedFieldNames = request.fieldSelection!.names
  selectedFieldNames.value = fieldNames
  const session = request.onFirstPrompt!({ insertMode: 'replace' })

  return { session, fieldModel, selectedFieldNames }
}

function outputSchemaFields(fieldModel: MockLanguageModelV4, runIndex: number) {
  const { responseFormat } = fieldModel.doStreamCalls[runIndex]!
  return Object.keys((responseFormat as { schema: { properties: object } }).schema.properties)
}

it('resolves the userPrompt through the button-options route', async () => {
  api.get.mockResolvedValue({ userPrompt: 'Write about Kirby' })

  await clickButton({ userPrompt: 'Write about {{ page.title }}' })

  expect(api.get).toHaveBeenCalledWith(
    PLUGIN_BUTTON_OPTIONS_API_ROUTE,
    { path: 'pages/about' },
    { silent: true },
  )
  expect(openComposer).toHaveBeenCalledWith(
    expect.objectContaining({ userPrompt: 'Write about Kirby' }),
  )
})

it('keeps its own userPrompt when the button-options route answers a null userPrompt', async () => {
  api.get.mockResolvedValue({ userPrompt: null, systemPrompt: null })

  await clickButton({ userPrompt: 'Write about Kirby' })

  expect(openComposer).toHaveBeenCalledWith(
    expect.objectContaining({ userPrompt: 'Write about Kirby' }),
  )
})

it('skips the button-options route without a prompt', async () => {
  await clickButton()

  expect(api.get).not.toHaveBeenCalled()
})

it("builds a run's output schema from the selected fields only", async () => {
  const { session, fieldModel, selectedFieldNames } = await startSessionFor(
    ['text'],
    { text: 'About us' },
    { title: 'Us' },
  )

  await session.run('Write the text')
  selectedFieldNames.value = ['title']
  await session.run('Now the title')

  expect(outputSchemaFields(fieldModel, 0)).toEqual(['text'])
  expect(outputSchemaFields(fieldModel, 1)).toEqual(['title'])
  expect(content.value).toEqual({ title: 'Us', text: 'About us' })
})

it('steps a field that joined for a follow-up back to what it held then', async () => {
  const { session, selectedFieldNames } = await startSessionFor(
    ['text'],
    { text: 'About us' },
    { title: 'Us' },
  )
  await session.run('Write the text')
  content.value = { ...content.value, title: 'Our story' }
  selectedFieldNames.value = ['title']
  await session.run('Now the title')

  await session.step(-1)

  expect(content.value).toEqual({ title: 'Our story', text: '' })
})

it('takes a field changed by hand out of the session', async () => {
  const { session, selectedFieldNames } = await startSessionFor(['title', 'text'], {
    title: 'Us',
    text: 'About us',
  })
  await session.run('Write both')

  content.value = { ...content.value, title: 'Mine' }
  await session.step(-1)

  expect(selectedFieldNames.value).toEqual(['text'])
  expect(content.value).toEqual({ title: 'Mine', text: '' })
})

it('keeps an earlier result off a field that joins again after a change by hand', async () => {
  const { session, selectedFieldNames } = await startSessionFor(
    ['title', 'text'],
    { title: 'Us', text: 'About us' },
    { title: 'We', text: '' },
  )
  await session.run('Write both')
  content.value = { ...content.value, title: 'Mine' }
  selectedFieldNames.value = ['title', 'text']
  await session.run('A shorter title')
  expect(content.value).toEqual({ title: 'We', text: 'About us' })

  await session.step(0)

  expect(content.value).toEqual({ title: 'Mine', text: 'About us' })
})

it('ends the session once a change by hand took its last field', async () => {
  const { session } = await startSessionFor(['title'], { title: 'Us' })
  await session.run('Write the title')

  content.value = { ...content.value, title: 'Mine' }

  expect(activeSession.value).toBeUndefined()
})

it('keeps the session open for a field selected for the next run', async () => {
  const { session, selectedFieldNames } = await startSessionFor(
    ['title'],
    { title: 'Us' },
    { text: 'About us' },
  )
  await session.run('Write the title')
  selectedFieldNames.value = ['title', 'text']

  content.value = { ...content.value, title: 'Mine' }
  await session.run('Now the text')

  expect(content.value).toEqual({ title: 'Mine', text: 'About us' })
})

it('keeps the disabled prop Kirby passes off its button', () => {
  const wrapper = shallowMount(ViewButton, { attrs: { disabled: true } })

  expect(wrapper.findComponent(ViewButtonBody).props('disabled')).toBe(false)
})

it('emits abort instead of click while hovered with isGenerating', async () => {
  const wrapper = mount(ViewButtonBody, {
    props: { label: 'Copilot', isGenerating: true },
    global: { components: { 'k-button': KButton } },
  })

  await wrapper.trigger('mouseenter')
  await wrapper.find('button').trigger('click')
  expect(wrapper.emitted('abort')).toHaveLength(1)
  expect(wrapper.emitted('click')).toBeUndefined()
})
