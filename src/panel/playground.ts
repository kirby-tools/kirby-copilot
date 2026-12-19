import type { Panel } from 'kirby-types'
import type { Plugin } from 'vue'
import type { ProviderDefinition } from './constants'
import { usePanel } from 'kirbyuse'
import { watch } from 'vue'
import { PROVIDER_REGISTRY, STORAGE_KEY_PREFIX } from './constants'

const STORAGE_KEY = `${STORAGE_KEY_PREFIX}playgroundSettings`
const PROVIDER_FIELD = 'modelprovider'

export const keepPlaygroundSettings: Plugin = () => {
  // Plugins install before `window.panel` is the Panel.
  queueMicrotask(() => persistPlaygroundSettings(usePanel()))
}

/**
 * The shared demo stores no unsaved change, so every view load would bring the
 * defaults back and send the visitor's API key to the default provider.
 */
export function persistPlaygroundSettings(panel: Panel) {
  watch(
    () => [panel.view.props.versions, JSON.stringify(pickSettings(panel))] as const,
    ([versions, settings], previousSources) => {
      if (!settings) return

      // Kirby replaces the versions with a view load and changes them in place
      // with an edit or a discard.
      if (versions === previousSources?.[0]) {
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

function pickSettings(panel: Panel) {
  const content: Record<string, unknown> | undefined = panel.view.props.versions?.changes
  if (!content || !(PROVIDER_FIELD in content)) return

  const settingsFields = [
    PROVIDER_FIELD,
    'reasoningeffort',
    ...Object.values<ProviderDefinition>(PROVIDER_REGISTRY).flatMap(
      (provider) => provider.playgroundModelField ?? [],
    ),
  ]

  return Object.fromEntries(
    settingsFields.filter((field) => field in content).map((field) => [field, content[field]]),
  )
}
