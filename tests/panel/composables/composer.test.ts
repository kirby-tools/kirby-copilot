// @vitest-environment happy-dom
import type { SessionSink } from '../../../src/panel/composables'
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import {
  activeSession,
  closeComposer,
  composerDraft,
  composerRequest,
  openComposer,
  startSession,
  submitComposer,
} from '../../../src/panel/composables'

const panel = vi.hoisted(() => ({
  isLoading: false,
  view: { title: 'Home', path: 'pages/home' },
  language: { code: null, name: null },
  t: (key: string) => key,
  notification: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  events: { on: vi.fn(), off: vi.fn() },
}))

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...(await importOriginal<typeof import('kirbyuse')>()),
    ...baseKirbyuseMock(),
    usePanel: () => panel,
    useContent: () => ({ currentContent: { value: {} } }),
  }
})

const sink: SessionSink = { render: () => {} }

afterEach(() => {
  vi.clearAllMocks()
  closeComposer()
  composerDraft.prompt.value = ''
})

it('closeComposer ends the session of the composer', () => {
  openComposer({ session: startSession({ sink }) })

  closeComposer()

  expect(activeSession.value).toBeUndefined()
})

it('closes the composer once its session ends', () => {
  const session = startSession({ sink })
  openComposer({ session })

  session.end()

  expect(composerRequest.value).toBeUndefined()
})

it('openComposer drops the untouched userPrompt of the request before', () => {
  const { prompt } = composerDraft

  openComposer({ userPrompt: 'Summarize the page' })
  openComposer({})

  expect(prompt.value).toBe('')
})

it('openComposer keeps a userPrompt the editor changed as the draft', () => {
  const { prompt } = composerDraft

  openComposer({ userPrompt: 'Summarize the page' })
  prompt.value = 'Summarize the page in two sentences'
  openComposer({})

  expect(prompt.value).toBe('Summarize the page in two sentences')
})

it('submitComposer restores the prompt of a run that left no result', async () => {
  const { prompt } = composerDraft
  let promptDuringRun: string | undefined
  openComposer({
    onFirstPrompt: () =>
      startSession({
        sink,
        prepareRun: () => {
          promptDuringRun = prompt.value
          return false
        },
      }),
  })
  prompt.value = 'Write a haiku'

  await submitComposer()

  expect(promptDuringRun).toBe('')
  expect(prompt.value).toBe('Write a haiku')
})

it('submitComposer refuses a draft without a selected field', async () => {
  const onFirstPrompt = vi.fn()
  openComposer({ fieldSelection: { fields: [], names: ref([]) }, onFirstPrompt })
  composerDraft.prompt.value = 'Write a haiku'

  await submitComposer()

  expect(onFirstPrompt).not.toHaveBeenCalled()
  expect(panel.notification.info).toHaveBeenCalledWith('johannschopplich.copilot.selectFields')
})
