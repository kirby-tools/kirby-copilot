// @vitest-environment happy-dom
import { flushPromises, shallowMount } from '@vue/test-utils'
import { MockLanguageModelV4 } from 'ai/test'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import Field from '../../../src/panel/components/Field.vue'
import FieldBody from '../../../src/panel/components/Ui/FieldBody.vue'
import { activeSession } from '../../../src/panel/composables'
import { createAnswerModel } from '../helpers/mock-model'
import { field } from '../utils'

const content = ref<Record<string, unknown>>({})
const saves: Record<string, unknown>[] = []
const model = vi.hoisted(() => ({ current: undefined as unknown }))
const openComposer = vi.hoisted(() => vi.fn())

const panel = {
  isLoading: false,
  t: (key: string) => key,
  view: { title: 'Site', path: 'site/preview/changes' },
  language: { code: null, name: null },
  notification: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  error: vi.fn(),
  events: { on: vi.fn(), off: vi.fn() },
}

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...(await importOriginal<typeof import('kirbyuse')>()),
    ...baseKirbyuseMock(),
    useContent: () => ({
      currentContent: content,
      isEditable: ref(true),
      modelPath: ref('site'),
      update: async (values: Record<string, unknown>, shouldSave: boolean) => {
        content.value = { ...content.value, ...values }
        if (shouldSave) saves.push(values)
      },
    }),
    usePanel: () => panel,
  }
})

vi.mock('@kirby-tools/licensing/components', () => ({
  LicensingButtonGroup: {},
}))

vi.mock('../../../src/panel/composables', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/panel/composables')>()),
  ensurePlaygroundApiKey: () => true,
  openComposer,
  useFilePreviews: () => ref([]),
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: async () => ({
    config: { provider: 'openai', providers: { openai: { model: 'test', hasApiKey: true } } },
  }),
}))

vi.mock('../../../src/panel/utils/ai', () => ({
  loadAIModule: async () => ({
    ...(await import('../../../src/assets/ai')),
    createOpenAI: () => ({ languageModel: () => model.current }),
  }),
}))

function mountField(props: Record<string, unknown> = {}) {
  return shallowMount(Field, {
    props: {
      name: 'copilot',
      label: 'Copilot',
      field: field({ name: 'Text', type: 'textarea' }),
      userPrompt: 'Write an intro',
      licenseStatus: 'active',
      licenseDialog: '',
      ...props,
    },
  })
}

async function generate(wrapper: ReturnType<typeof mountField>, expectedText: string) {
  wrapper.findComponent(FieldBody).vm.$emit('generate')
  await vi.waitFor(() => {
    expect(content.value.text).toBe(expectedText)
    expect(wrapper.findComponent(FieldBody).props('canUndo')).toBe(true)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  activeSession.value?.end()
  content.value = { text: 'Hello. ' }
  saves.length = 0
})

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

it("keeps the prompt's native input events off the form", () => {
  const onInput = vi.fn()
  const wrapper = shallowMount(Field, {
    props: {
      name: 'copilot',
      label: 'Copilot',
      licenseStatus: 'active',
      licenseDialog: '',
    },
    attrs: { onInput },
  })

  wrapper.element.dispatchEvent(new Event('input', { bubbles: true }))

  expect(onInput).not.toHaveBeenCalled()
})

it('restores the prompt stored under the model path and the field name', () => {
  localStorage.setItem(
    'kirby$copilot$T6aqyZkNt9B2J-0c_dpipAOdZp5XPumahS6OYsqswFM$prompt',
    'Stored prompt',
  )

  const wrapper = shallowMount(Field, {
    props: {
      name: 'copilot',
      label: 'Copilot',
      field: field({ name: 'Text', type: 'textarea' }),
      licenseStatus: 'active',
      licenseDialog: '',
    },
  })

  expect(wrapper.findComponent(FieldBody).props('prompt')).toBe('Stored prompt')
})

it('keeps the composer closed while the file view image loads', async () => {
  const response = Promise.withResolvers<Response>()
  vi.stubGlobal(
    'fetch',
    vi.fn(() => response.promise),
  )
  model.current = createAnswerModel('Welcome.')
  const wrapper = mountField({ modelFile: { mime: 'image/png', url: '/media/photo.png' } })

  wrapper.findComponent(FieldBody).vm.$emit('generate')
  await flushPromises()
  expect(openComposer).not.toHaveBeenCalled()

  response.resolve(new Response('image'))
  await vi.waitFor(() => expect(openComposer).toHaveBeenCalledOnce())
  activeSession.value?.end()
})

it('opens the composer once when the editor generates again while the image loads', async () => {
  const response = Promise.withResolvers<Response>()
  vi.stubGlobal(
    'fetch',
    vi.fn(() => response.promise.then((loaded) => loaded.clone())),
  )
  model.current = createAnswerModel('Welcome.')
  const wrapper = mountField({ modelFile: { mime: 'image/png', url: '/media/photo.png' } })

  wrapper.findComponent(FieldBody).vm.$emit('generate')
  await flushPromises()
  wrapper.findComponent(FieldBody).vm.$emit('generate')
  await flushPromises()
  response.resolve(new Response('image'))
  await vi.waitFor(() => expect(openComposer).toHaveBeenCalled())
  await flushPromises()

  expect(openComposer).toHaveBeenCalledOnce()
  activeSession.value?.end()
})

it('reports a file view image that answers 404', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('Not found', { status: 404 })),
  )
  const wrapper = mountField({ modelFile: { mime: 'image/png', url: '/media/photo.png' } })

  wrapper.findComponent(FieldBody).vm.$emit('generate')
  await vi.waitFor(() => {
    expect(panel.error).toHaveBeenCalledExactlyOnceWith(new Error('Failed to load photo.png (404)'))
  })
  expect(activeSession.value).toBeUndefined()
})

it('starts over from what the field held when the editor generates again', async () => {
  model.current = createAnswerModel('Welcome.', 'Good morning.')
  const wrapper = mountField()

  await generate(wrapper, 'Hello. Welcome.')
  await generate(wrapper, 'Hello. Good morning.')
})

it('writes the result over what the field held with insertMode `replace`', async () => {
  model.current = createAnswerModel('Welcome.')
  const wrapper = mountField({ insertMode: 'replace' })

  await generate(wrapper, 'Welcome.')
})

it('separates the result from text that ends without whitespace by a space', async () => {
  model.current = createAnswerModel('Welcome.')
  content.value = { text: 'Hello.' }
  const wrapper = mountField()

  await generate(wrapper, 'Hello. Welcome.')
})

it('adds no space after text that ends on a tag', async () => {
  model.current = createAnswerModel('Welcome.')
  content.value = { text: '<p>Hello.</p>' }
  const wrapper = mountField({ field: field({ name: 'Text', type: 'writer' }) })

  await generate(wrapper, '<p>Hello.</p>Welcome.')
})

it('saves only the final result of a run', async () => {
  model.current = createAnswerModel('Welcome.')
  const wrapper = mountField()

  await generate(wrapper, 'Hello. Welcome.')

  expect(saves).toEqual([{ text: 'Hello. Welcome.' }])
})

it('restores what the field held before the session on undo', async () => {
  model.current = createAnswerModel('Welcome.')
  const wrapper = mountField()
  await generate(wrapper, 'Hello. Welcome.')

  wrapper.findComponent(FieldBody).vm.$emit('undo')

  await vi.waitFor(() => expect(activeSession.value).toBeUndefined())
  expect(content.value.text).toBe('Hello. ')
})

it('ends the session when the editor changes the field by hand', async () => {
  model.current = createAnswerModel('Welcome.')
  const wrapper = mountField()
  await generate(wrapper, 'Hello. Welcome.')

  content.value = { text: 'Mine' }

  expect(activeSession.value).toBeUndefined()
})

it('ends the session after a first run that leaves no result', async () => {
  model.current = new MockLanguageModelV4({
    doStream: async () => {
      throw new Error('Overloaded')
    },
  })
  const wrapper = mountField()

  wrapper.findComponent(FieldBody).vm.$emit('generate')
  await vi.waitFor(() => expect(panel.notification.error).toHaveBeenCalled())

  await vi.waitFor(() => expect(activeSession.value).toBeUndefined())
})
