import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installStorageMocks } from '../helpers/mock-storage'

const storage = installStorageMocks()

beforeEach(() => {
  storage.reset()
  vi.resetModules()
})

async function loadComposable() {
  const historyModule = await import('../../../src/panel/composables/generation-history')
  return historyModule.useGenerationHistory()
}

async function seedStorage(entries: unknown) {
  const { getHashedStorageKey } = await import('../../../src/panel/utils/shared')
  const key = getHashedStorageKey('history', 'test-host')
  storage.set(key, JSON.stringify(entries))
}

describe('useGenerationHistory', () => {
  describe('addToHistory', () => {
    it('trims and dedupes by moving an existing entry to the front', async () => {
      const { history, addToHistory } = await loadComposable()
      addToHistory('a')
      addToHistory('b')
      addToHistory('  a  ')
      expect(history.value).toEqual(['a', 'b'])
    })

    it('caps the history at 50 entries', async () => {
      const { history, addToHistory } = await loadComposable()
      for (let i = 0; i < 55; i++) addToHistory(`entry-${i}`)

      expect(history.value).toHaveLength(50)
      expect(history.value[0]).toBe('entry-54')
      expect(history.value.at(-1)).toBe('entry-5')
    })
  })

  describe('navigateHistory', () => {
    it('up walks from newest to oldest', async () => {
      await seedStorage(['c', 'b', 'a'])
      const { navigateHistory } = await loadComposable()
      expect(navigateHistory('up')).toBe('c')
      expect(navigateHistory('up')).toBe('b')
      expect(navigateHistory('up')).toBe('a')
    })

    it('up returns undefined at the oldest entry', async () => {
      await seedStorage(['only'])
      const { navigateHistory } = await loadComposable()
      navigateHistory('up')
      expect(navigateHistory('up')).toBeUndefined()
    })

    it('down walks back toward the newest entry', async () => {
      await seedStorage(['c', 'b', 'a'])
      const { navigateHistory } = await loadComposable()
      navigateHistory('up')
      navigateHistory('up')
      expect(navigateHistory('down')).toBe('c')
    })

    it('down past the freshest entry returns lastPrompt and resets currentIndex', async () => {
      await seedStorage(['c', 'b'])
      const { navigateHistory, lastPrompt, currentIndex } = await loadComposable()
      lastPrompt.value = 'in-progress'
      navigateHistory('up') // index 0 = "c"
      expect(navigateHistory('down')).toBe('in-progress')
      expect(currentIndex.value).toBe(-1)
    })
  })
})
