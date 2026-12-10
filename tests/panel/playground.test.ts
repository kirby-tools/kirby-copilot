import type { Panel } from 'kirby-types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { persistPlaygroundSettings } from '../../src/panel/playground'

const SERVER_CONTENT = { modelprovider: 'google', anthropicmodel: 'claude-sonnet-5', title: 'Site' }

beforeEach(() => {
  const storage = new Map<string, string>()

  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
})

describe('persistPlaygroundSettings', () => {
  it('brings the picked provider and model back after a view load', async () => {
    const panel = createPanel()
    persistPlaygroundSettings(panel)

    panel.content.merge({ modelprovider: 'anthropic', anthropicmodel: 'claude-opus-5' })
    await nextTick()
    loadView(panel)
    await nextTick()

    expect(panel.content.version('changes')).toEqual({
      ...SERVER_CONTENT,
      modelprovider: 'anthropic',
      anthropicmodel: 'claude-opus-5',
    })
  })

  it('brings the pick of the browser session back once it is installed', () => {
    sessionStorage.setItem(
      'kirby$copilot$playgroundSettings',
      JSON.stringify({ modelprovider: 'anthropic' }),
    )
    const panel = createPanel()
    persistPlaygroundSettings(panel)

    expect(panel.content.version('changes')).toEqual({
      ...SERVER_CONTENT,
      modelprovider: 'anthropic',
    })
  })

  it('keeps the defaults of a discard after a view load', async () => {
    const panel = createPanel()
    persistPlaygroundSettings(panel)

    panel.content.merge({ modelprovider: 'anthropic' })
    await nextTick()
    // Kirby's discard replaces the changes inside the loaded view.
    panel.view.props.versions.changes = { ...SERVER_CONTENT }
    await nextTick()
    loadView(panel)
    await nextTick()

    expect(panel.content.version('changes')).toEqual(SERVER_CONTENT)
  })

  it('leaves a view without the settings fields as it loaded', async () => {
    const panel = createPanel()
    persistPlaygroundSettings(panel)

    panel.content.merge({ modelprovider: 'anthropic' })
    await nextTick()
    loadView(panel, { title: 'Article' })
    await nextTick()

    expect(panel.content.version('changes')).toEqual({ title: 'Article' })
  })
})

function createPanel() {
  const panel = reactive({
    view: { props: {} as { versions: Record<string, Record<string, unknown>> } },
    content: {
      version: (versionId: string) => panel.view.props.versions[versionId],
      merge: (values: Record<string, unknown>) =>
        Object.assign(panel.view.props.versions.changes!, values),
    },
  })

  loadView(panel)

  return panel as typeof panel & Panel
}

/** Loads a view as the shared demo does: without the unsaved changes. */
function loadView(
  panel: { view: { props: unknown } },
  content: Record<string, unknown> = SERVER_CONTENT,
) {
  panel.view.props = { versions: { latest: { ...content }, changes: { ...content } } }
}
