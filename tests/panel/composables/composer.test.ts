import { afterEach, expect, it, vi } from 'vitest'
import { closeComposer, openComposer, useComposerState } from '../../../src/panel/composables'

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  return {
    ...(await importOriginal<typeof import('kirbyuse')>()),
    ...baseKirbyuseMock(),
  }
})

afterEach(() => {
  closeComposer()
  useComposerState().reset()
})

it('openComposer drops the untouched userPrompt of the request before', () => {
  const { prompt } = useComposerState()

  openComposer({ userPrompt: 'Summarize the page' })
  openComposer({})

  expect(prompt.value).toBe('')
})

it('openComposer keeps a userPrompt the editor changed as the draft', () => {
  const { prompt } = useComposerState()

  openComposer({ userPrompt: 'Summarize the page' })
  prompt.value = 'Summarize the page in two sentences'
  openComposer({})

  expect(prompt.value).toBe('Summarize the page in two sentences')
})
