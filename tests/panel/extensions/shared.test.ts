// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { closeComposer, composerRequest } from '../../../src/panel/composables'
import { composeTextForField } from '../../../src/panel/extensions/shared'

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...(await importOriginal<typeof import('kirbyuse')>()),
    ...baseKirbyuseMock(),
    usePanel: () => ({ drawer: {} }),
  }
})

afterEach(() => closeComposer())

it('composeTextForField opens the composer with the container of a focused block as the activeField', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  document.body.innerHTML = `
    <div class="k-field k-field-name-content">
      <div class="k-block-container k-block-container-fieldset-text">
        <div class="k-block"><div contenteditable="true" tabindex="0"></div></div>
      </div>
    </div>
  `
  document.querySelector<HTMLElement>('[contenteditable]')!.focus()

  composeTextForField(undefined, { createSink: vi.fn() })

  expect(composerRequest.value?.activeField?.element).toBe(
    document.querySelector('.k-block-container'),
  )
})
