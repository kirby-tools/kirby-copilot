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
const writableFields = [
  field({ name: 'title', type: 'text', label: 'Title' }),
  field({ name: 'text', type: 'textarea', label: 'Text' }),
]
const model = vi.hoisted(() => ({ current: undefined as unknown }))
const openComposer = vi.hoisted(() => vi.fn())
const pluginConfig = vi.hoisted(() => ({ viewContent: true }))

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
      ...writableFields,
      field({ name: 'author', type: 'text', label: 'Author', disabled: true }),
    ],
  }),
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: async () => ({
    config: {
      provider: 'openai',
      providers: { openai: { model: 'test', hasApiKey: true } },
      viewContent: pluginConfig.viewContent,
    },
  }),
}))

vi.mock('../../../src/panel/utils/ai', () => ({
  loadAIModule: async () => ({
    ...(await import('../../../src/assets/ai')),
    createOpenAI: () => ({ languageModel: () => model.current }),
  }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  activeSession.value?.end()
  content.value = { title: 'About', text: '' }
  pluginConfig.viewContent = true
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

it('sends its own systemPrompt when the button-options route answers a null systemPrompt', async () => {
  api.get.mockResolvedValue({ userPrompt: null, systemPrompt: null })
  const fieldModel = createAnswerModel(JSON.stringify({ text: 'About us' }))
  model.current = fieldModel
  const request = await clickButton({ systemPrompt: 'Answer in a formal tone' })
  request.fieldSelection!.names.value = ['text']

  await request.onFirstPrompt!({ insertMode: 'replace' }).run('Write the text')

  expect(fieldModel.doStreamCalls[0]!.prompt[0]).toEqual(
    expect.objectContaining({
      role: 'system',
      content: expect.stringContaining('Answer in a formal tone'),
    }),
  )
})

it('offers no field with disabled: true', async () => {
  const request = await clickButton()

  expect(request.fieldSelection!.fields.map((field) => field.name)).toEqual(['title', 'text'])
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

async function firstUserPrompt(props: Record<string, unknown> = {}) {
  const fieldModel = createAnswerModel(JSON.stringify({ text: 'About us' }))
  model.current = fieldModel
  content.value = { title: 'About', text: '', author: 'Ada' }
  const request = await clickButton(props)
  request.fieldSelection!.names.value = ['text']

  await request.onFirstPrompt!({ insertMode: 'replace' }).run('Write the text')

  return lastUserPrompt(fieldModel, 0)
}

function lastUserPrompt(fieldModel: MockLanguageModelV4, runIndex: number) {
  const userMessage = fieldModel.doStreamCalls[runIndex]!.prompt.findLast(
    ({ role }) => role === 'user',
  )!
  return (userMessage.content as { text: string }[]).map(({ text }) => text).join('')
}

it('sends the view content with a run, the fields it cannot write included', async () => {
  expect(await firstUserPrompt()).toBe(
    'Write the text\n\n<view_content>\n{"title":"About","author":"Ada"}\n</view_content>',
  )
})

it('sends the view content as it is when a prompt starts the history over', async () => {
  const fieldModel = createAnswerModel(
    JSON.stringify({ text: '' }),
    JSON.stringify({ text: 'About us' }),
  )
  model.current = fieldModel
  content.value = { title: 'About', text: '', author: 'Ada' }
  const request = await clickButton()
  request.fieldSelection!.names.value = ['text']
  const session = request.onFirstPrompt!({ insertMode: 'replace' })

  // An answer with no content leaves no result for the next prompt to revise.
  await session.run('Write the text')
  content.value = { ...content.value, author: 'Grace' }
  await session.run('Write the text')

  expect(lastUserPrompt(fieldModel, 1)).toBe(
    'Write the text\n\n<view_content>\n{"title":"About","author":"Grace"}\n</view_content>',
  )
})

it.each([
  { button: false, global: true, isSent: false },
  { button: undefined, global: false, isSent: false },
  { button: true, global: false, isSent: true },
])(
  'resolves viewContent to $isSent from $button on the button and $global in the config',
  async ({ button, global, isSent }) => {
    pluginConfig.viewContent = global

    expect((await firstUserPrompt({ viewContent: button })).includes('<view_content>')).toBe(isSent)
  },
)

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
