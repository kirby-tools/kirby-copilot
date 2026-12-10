import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useModelFields } from '../../../src/panel/composables/model-fields'
import { PLUGIN_MODEL_FIELDS_API_ROUTE } from '../../../src/panel/constants'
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

it('drops the fields that save no value', async () => {
  api.get.mockResolvedValue({
    text: field({ type: 'textarea', name: 'text' }),
    copilot: field({ type: 'copilot', name: 'copilot', saveable: false }),
    children: field({ type: 'pagelist', name: 'children', saveable: false }),
  })

  const fields = await useModelFields().getModelFields()

  expect(api.get).toHaveBeenCalledWith(
    PLUGIN_MODEL_FIELDS_API_ROUTE,
    { path: 'pages/about' },
    { silent: true },
  )
  expect(fields.map((field) => field.name)).toEqual(['text'])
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
