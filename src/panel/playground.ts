import type { Panel } from 'kirby-types'
import type { Plugin } from 'vue'
import type { ProviderDefinition } from './constants'
import { usePanel } from 'kirbyuse'
import { watch } from 'vue'
import { PROVIDER_REGISTRY, STORAGE_KEY_PREFIX } from './constants'

const STORAGE_KEY = `${STORAGE_KEY_PREFIX}playgroundSettings`
const PROVIDER_FIELD = 'modelprovider'

/** Content fields of the playground's site blueprint that set up a generation. */
const SETTINGS_FIELDS = [
  PROVIDER_FIELD,
  'reasoningeffort',
  ...Object.values<ProviderDefinition>(PROVIDER_REGISTRY).flatMap(
    (provider) => provider.playgroundModelField ?? [],
  ),
]

export const keepPlaygroundSettings: Plugin = () => {
  // Plugins install before `window.panel` is the Panel.
  queueMicrotask(() => persistPlaygroundSettings(usePanel()))
}

/**
 * Keeps the provider, model, and reasoning effort a visitor picks for the
 * browser session. The shared demo stores no unsaved change, so every view
 * load would bring the defaults back and send the visitor's API key to the
 * default provider.
 */
export function persistPlaygroundSettings(panel: Panel) {
  watch(
    () => [panel.view.props.versions, JSON.stringify(pickSettings(panel))] as const,
    ([versions, settings], previous) => {
      if (!settings) return

      // Kirby replaces the versions with a view load and changes them in place
      // with an edit or a discard.
      if (versions === previous?.[0]) {
        sessionStorage.setItem(STORAGE_KEY, settings)
        return
      }

      const storedSettings = sessionStorage.getItem(STORAGE_KEY)
      if (storedSettings && storedSettings !== settings) {
        panel.content.merge(JSON.parse(storedSettings))
      }
    },
    { immediate: true },
  )
}

/** Settings in the unsaved content, or `undefined` in a view without the settings fields. */
function pickSettings(panel: Panel) {
  const content: Record<string, unknown> | undefined = panel.view.props.versions?.changes
  if (!content || !(PROVIDER_FIELD in content)) return

  return Object.fromEntries(
    SETTINGS_FIELDS.filter((field) => field in content).map((field) => [field, content[field]]),
  )
}
