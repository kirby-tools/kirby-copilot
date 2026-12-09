// @vitest-environment happy-dom
import type { Session } from '../../../src/panel/composables'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import ComposerHost from '../../../src/panel/components/ComposerHost.vue'
import { activeSession, closeComposer, openComposer } from '../../../src/panel/composables'

const panel = {
  view: { path: 'site' },
  language: { code: null },
  drawer: { isOpen: false, id: null },
}

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...(await importOriginal<typeof import('kirbyuse')>()),
    ...baseKirbyuseMock(),
    usePanel: () => panel,
  }
})

vi.mock('../../../src/panel/components/Composer.vue', () => ({
  default: { render: () => null },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  closeComposer()
  activeSession.value = undefined
})

function mountHost() {
  document.body.innerHTML = `
    <main class="k-panel-main">
      <div class="k-field k-field-name-content">
        <div class="k-field k-field-name-text"></div>
      </div>
      <div class="k-field k-field-name-text"></div>
    </main>
  `
  mount(ComposerHost)

  return document.querySelector<HTMLElement>('.k-panel-main > .k-field-name-text')!
}

it('marks the activeField as the sink while the composer is open', async () => {
  const fieldElement = mountHost()

  openComposer({ activeField: { element: fieldElement } })
  await nextTick()
  expect(fieldElement.dataset.copilotSink).toBe('')

  closeComposer()
  await nextTick()
  expect(fieldElement.dataset.copilotSink).toBeUndefined()
})

it('marks the top-level field named by sinkFieldName as the sink', async () => {
  const fieldElement = mountHost()

  openComposer({ sinkFieldName: 'text' })
  await nextTick()

  expect(fieldElement.dataset.copilotSink).toBe('')
})

it('marks the activeField as generating while its session runs', async () => {
  const fieldElement = mountHost()
  const isRunning = ref(false)
  const session = { isRunning } as Session
  activeSession.value = session

  openComposer({ session, activeField: { element: fieldElement } })
  await nextTick()
  expect(fieldElement.dataset.copilotSink).toBe('')

  isRunning.value = true
  await nextTick()
  expect(fieldElement.dataset.copilotSink).toBe('generating')
})

it('scrolls the activeField into view once when the composer opens', async () => {
  const fieldElement = mountHost()
  fieldElement.scrollIntoView = vi.fn()
  const isRunning = ref(false)
  const session = { isRunning } as Session
  activeSession.value = session

  openComposer({ session, activeField: { element: fieldElement } })
  await nextTick()
  expect(fieldElement.scrollIntoView).toHaveBeenCalledTimes(1)

  isRunning.value = true
  await nextTick()
  expect(fieldElement.scrollIntoView).toHaveBeenCalledTimes(1)
})
