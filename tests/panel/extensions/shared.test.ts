// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { closeComposer, composerRequest } from '../../../src/panel/composables'
import { composeTextForField } from '../../../src/panel/extensions/shared'
import { field } from '../utils'

const panel = vi.hoisted(() => ({ drawer: {}, view: { path: 'site' }, language: { code: null } }))
const onFieldsLoad = vi.hoisted(() => ({ current: undefined as (() => void) | undefined }))

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...(await importOriginal<typeof import('kirbyuse')>()),
    ...baseKirbyuseMock(),
    usePanel: () => panel,
  }
})

vi.mock('../../../src/panel/composables/model-fields', () => ({
  useModelFields: () => ({
    async getModelFields() {
      onFieldsLoad.current?.()
      return [
        field({ name: 'text', type: 'textarea', copilot: { userPrompt: 'Summarize the page' } }),
      ]
    },
  }),
}))

afterEach(() => {
  closeComposer()
  panel.view.path = 'site'
  onFieldsLoad.current = undefined
})

it('composeTextForField opens the composer with the container of a focused block as the activeField', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  document.body.innerHTML = `
    <div class="k-field k-field-name-content">
      <div class="k-block-container k-block-container-fieldset-text">
        <div class="k-block"><div contenteditable="true" tabindex="0"></div></div>
      </div>
    </div>
  `
  document.querySelector<HTMLElement>('[contenteditable]')!.focus()

  await composeTextForField(undefined, { createSink: vi.fn() })

  expect(composerRequest.value?.activeField?.element).toBe(
    document.querySelector('.k-block-container'),
  )
})

it('composeTextForField opens the composer with the userPrompt the blueprint predefines for the focused field', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  document.body.innerHTML = `
    <div class="k-field k-field-name-text"><textarea></textarea></div>
  `
  document.querySelector('textarea')!.focus()

  await composeTextForField(undefined, { createSink: vi.fn() })

  expect(composerRequest.value?.userPrompt).toBe('Summarize the page')
})

it('composeTextForField opens no composer once the view changed while the fields loaded', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  document.body.innerHTML = `
    <div class="k-field k-field-name-text"><textarea></textarea></div>
  `
  document.querySelector('textarea')!.focus()
  onFieldsLoad.current = () => {
    panel.view.path = 'pages/about'
  }

  await composeTextForField(undefined, { createSink: vi.fn() })

  expect(composerRequest.value).toBeUndefined()
})
