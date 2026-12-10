import { createGlobalState } from 'kirbyuse'
import { ref } from 'vue'
import { getHashedStorageKey } from '../utils/shared'

const MAX_HISTORY = 50

export const useGenerationHistory = createGlobalState(() => {
  const storageKey = getHashedStorageKey('history', window.location.hostname)
  const history = ref<string[]>(JSON.parse(localStorage.getItem(storageKey) || '[]'))
  const lastPrompt = ref('')
  const currentIndex = ref(-1)

  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey) return

    const shownPrompt = history.value[currentIndex.value]
    history.value = JSON.parse(event.newValue || '[]')
    // An entry from another tab shifts the position of the one on screen.
    currentIndex.value = shownPrompt === undefined ? -1 : history.value.indexOf(shownPrompt)
  })

  function saveHistory() {
    localStorage.setItem(storageKey, JSON.stringify(history.value))
  }

  function addToHistory(prompt: string) {
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return
    }

    const trimmedPrompt = prompt.trim()

    // Move existing entries to the front so ArrowUp cycles don't repeat.
    const existingIndex = history.value.indexOf(trimmedPrompt)
    if (existingIndex !== -1) {
      history.value.splice(existingIndex, 1)
    }

    history.value.unshift(trimmedPrompt)

    if (history.value.length > MAX_HISTORY) {
      history.value = history.value.slice(0, MAX_HISTORY)
    }

    saveHistory()
    currentIndex.value = -1
  }

  function navigateHistory(direction: 'up' | 'down') {
    if (history.value.length === 0) return

    if (direction === 'up') {
      if (currentIndex.value + 1 < history.value.length) {
        currentIndex.value++
        return history.value[currentIndex.value]
      }
    } else if (direction === 'down') {
      if (currentIndex.value > 0) {
        currentIndex.value--
        return history.value[currentIndex.value]
      } else if (currentIndex.value === 0) {
        // Past the freshest entry: return the in-progress prompt so typing isn't lost.
        currentIndex.value = -1
        return lastPrompt.value
      }
    }
  }

  function getRecentEntries(limit = 10) {
    return history.value.slice(0, limit)
  }

  return {
    history,
    lastPrompt,
    currentIndex,
    addToHistory,
    navigateHistory,
    getRecentEntries,
  }
})
