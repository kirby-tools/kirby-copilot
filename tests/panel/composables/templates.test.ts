import type { PromptTemplate } from '../../../src/panel/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installStorageMocks } from '../helpers/mock-storage'

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  const { createGlobalState } = await importOriginal<typeof import('kirbyuse')>()
  return {
    ...baseKirbyuseMock(),
    createGlobalState,
  }
})

let idCounter = 0
vi.mock('utilful', async () => {
  const actual = await vi.importActual<typeof import('utilful')>('utilful')
  return {
    ...actual,
    generateRandomId: () => `rand-${++idCounter}`,
  }
})

vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)

const storage = installStorageMocks()

beforeEach(() => {
  storage.reset()
  idCounter = 0
  vi.resetModules()
})

afterEach(() => {
  vi.clearAllMocks()
})

async function loadComposable() {
  const templatesModule = await import('../../../src/panel/composables/templates')
  return templatesModule.usePromptTemplates()
}

async function seedStorage(templates: PromptTemplate[] | unknown) {
  const { getHashedStorageKey } = await import('../../../src/panel/utils/shared')
  const key = getHashedStorageKey('templates', 'test-host')
  storage.set(key, JSON.stringify(templates))
}

describe('usePromptTemplates', () => {
  describe('initial state', () => {
    it('loads stored templates verbatim when storage has data', async () => {
      await seedStorage([
        {
          id: 'stored-1',
          label: 'Stored Template',
          prompt: 'Do the thing',
          createdAt: 1_600_000_000_000,
        },
      ])

      const { templates } = await loadComposable()

      expect(templates.value).toEqual([
        {
          id: 'stored-1',
          label: 'Stored Template',
          prompt: 'Do the thing',
          createdAt: 1_600_000_000_000,
        },
      ])
    })
  })

  describe('addTemplate', () => {
    it('prepends a new template with a generated id and current timestamp', async () => {
      const { addTemplate, templates } = await loadComposable()

      const addedTemplate = addTemplate('My Label', 'My prompt')

      expect(addedTemplate).toMatchObject({
        id: 'rand-1',
        label: 'My Label',
        prompt: 'My prompt',
        createdAt: 1_700_000_000_000,
      })
      expect(templates.value[0]).toEqual(addedTemplate)
    })

    it.each([
      { field: 'label', label: '   ', prompt: 'prompt' },
      { field: 'prompt', label: 'label', prompt: '   ' },
    ])('returns undefined and adds nothing when $field is blank', async ({ label, prompt }) => {
      const { addTemplate, templates } = await loadComposable()

      expect(addTemplate(label, prompt)).toBeUndefined()
      expect(templates.value).toHaveLength(0)
    })

    it('enforces the 50-template limit by dropping the oldest', async () => {
      const { addTemplate, templates } = await loadComposable()

      for (let i = 0; i < 55; i++) {
        addTemplate(`label-${i}`, `prompt-${i}`)
      }

      expect(templates.value).toHaveLength(50)
      // Most recent add is at index 0.
      expect(templates.value[0]?.label).toBe('label-54')
      // Oldest kept is 55 - 50 = 5.
      expect(templates.value.at(-1)?.label).toBe('label-5')
    })
  })

  describe('setTemplates', () => {
    it('imports inputs with trimmed label and prompt', async () => {
      const { setTemplates, templates } = await loadComposable()

      setTemplates([
        { label: '  A  ', prompt: '  pa  ' },
        { label: 'B', prompt: 'pb' },
      ])

      expect(templates.value).toEqual([
        expect.objectContaining({ label: 'A', prompt: 'pa' }),
        expect.objectContaining({ label: 'B', prompt: 'pb' }),
      ])
    })

    it('skips entries with empty label or prompt (after trim)', async () => {
      const { setTemplates, templates } = await loadComposable()

      setTemplates([
        { label: '', prompt: 'p' },
        { label: '   ', prompt: 'p' },
        { label: 'A', prompt: '' },
        { label: 'A', prompt: '   ' },
        { label: 'keep', prompt: 'keep' },
      ])

      expect(templates.value).toHaveLength(1)
      expect(templates.value[0]).toMatchObject({
        label: 'keep',
        prompt: 'keep',
      })
    })

    it('matches existing entries by label first, preserving id and createdAt', async () => {
      await seedStorage([
        {
          id: 'existing-1',
          label: 'Summarize',
          prompt: 'Old prompt',
          createdAt: 1_600_000_000_000,
        },
      ])

      const { setTemplates, templates } = await loadComposable()

      setTemplates([{ label: 'Summarize', prompt: 'New prompt' }])

      expect(templates.value[0]).toEqual({
        id: 'existing-1',
        label: 'Summarize',
        prompt: 'New prompt',
        createdAt: 1_600_000_000_000,
      })
    })

    it('falls back to matching by prompt when no label match is found', async () => {
      await seedStorage([
        {
          id: 'existing-1',
          label: 'Old Label',
          prompt: 'Stable prompt',
          createdAt: 1_600_000_000_000,
        },
      ])

      const { setTemplates, templates } = await loadComposable()

      setTemplates([{ label: 'Renamed', prompt: 'Stable prompt' }])

      expect(templates.value[0]).toMatchObject({
        id: 'existing-1',
        label: 'Renamed',
        prompt: 'Stable prompt',
        createdAt: 1_600_000_000_000,
      })
    })

    it('assigns fresh ids to entries without a match', async () => {
      const { setTemplates, templates } = await loadComposable()

      setTemplates([{ label: 'New', prompt: 'p' }])

      expect(templates.value[0]?.id).toMatch(/^rand-/)
      expect(templates.value[0]?.createdAt).toBe(1_700_000_000_000)
    })
  })
})
