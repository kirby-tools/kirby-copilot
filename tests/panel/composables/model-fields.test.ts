import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useModelFields } from '../../../src/panel/composables/model-fields'
import { field } from '../utils'

const panel = { api: { get: vi.fn() }, language: { code: 'en' } }
const { api } = panel

vi.mock('kirbyuse', () => ({
  useContent: () => ({ modelPath: ref('pages/about') }),
  usePanel: () => panel,
}))

beforeEach(() => {
  panel.language.code = 'en'
})

it('getModelFields reads the fields again in another content language', async () => {
  panel.language.code = 'de'
  api.get.mockResolvedValue({ text: field({ type: 'textarea', name: 'text' }) })
  await useModelFields().getModelFields()

  panel.language.code = 'fr'
  api.get.mockResolvedValue({ texte: field({ type: 'textarea', name: 'texte' }) })

  expect((await useModelFields().getModelFields()).map((field) => field.name)).toEqual(['texte'])
})

it('getWritableFields drops a field Kirby disables, which getModelFields keeps', async () => {
  panel.language.code = 'it'
  api.get.mockResolvedValue({
    text: field({ type: 'textarea', name: 'text' }),
    price: field({ type: 'number', name: 'price', disabled: true }),
  })
  const { getModelFields, getWritableFields } = useModelFields()

  expect((await getModelFields()).map((field) => field.name)).toEqual(['text', 'price'])
  expect((await getWritableFields()).map((field) => field.name)).toEqual(['text'])
})

it('getModelFields drops a field with copilot: false', async () => {
  panel.language.code = 'es'
  api.get.mockResolvedValue({
    text: field({ type: 'textarea', name: 'text' }),
    theme: field({ type: 'text', name: 'theme', copilot: false }),
  })

  expect((await useModelFields().getModelFields()).map((field) => field.name)).toEqual(['text'])
})

it('getModelFields drops a field with copilot.generate: false and keeps one with copilot.agents: false', async () => {
  panel.language.code = 'pt'
  api.get.mockResolvedValue({
    text: field({ type: 'textarea', name: 'text' }),
    theme: field({ type: 'text', name: 'theme', copilot: { generate: false } }),
    tone: field({ type: 'text', name: 'tone', copilot: { agents: false } }),
  })

  expect((await useModelFields().getModelFields()).map((field) => field.name)).toEqual([
    'text',
    'tone',
  ])
})
