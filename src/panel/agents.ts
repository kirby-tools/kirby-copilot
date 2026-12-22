import type { Panel, PanelContentVersions } from 'kirby-types'
import type { Plugin, Ref } from 'vue'
import { useContent, usePanel } from 'kirbyuse'
import { watch } from 'vue'
import { usePluginContext } from './composables/plugin'
import { PLUGIN_AGENTS_LAST_WRITE_API_ROUTE } from './constants'

const CHECK_INTERVAL_MS = 10_000

export const guardAgentWrites: Plugin = () => {
  // Plugins install before `window.panel` is the Panel.
  queueMicrotask(() => {
    const panel = usePanel()
    const { modelPath } = useContent()

    whenAgentsEnabled(panel, () => {
      keepAgentWrites(panel, modelPath)
      reloadOnAgentWrites(panel, modelPath)
    })
  })
}

/**
 * The plugin context answers only a logged-in user, and the Panel logs in
 * without a page load.
 */
export function whenAgentsEnabled(panel: Panel, guard: () => void) {
  let hasAnswer = false

  watch(
    () => panel.view.timestamp,
    async () => {
      if (hasAnswer || !panel.user.id) return

      const pluginContext = await usePluginContext().catch(() => undefined)
      if (!pluginContext || hasAnswer) return

      hasAnswer = true
      if (pluginContext.config.agents) guard()
    },
    { immediate: true },
  )
}

export function keepAgentWrites(panel: Panel, modelPath: Readonly<Ref<string | undefined>>) {
  const { content } = panel
  // Each field's value as JSON, as far as the view knows the server holds it.
  let savedValues: Map<string, string> | undefined

  watch(
    () => panel.view.props.versions as PanelContentVersions | undefined,
    (versions) => {
      savedValues = versions
        ? new Map(
            Object.entries(versions.changes).map(([field, value]) => [
              field,
              JSON.stringify(value),
            ]),
          )
        : undefined
    },
    // A save after a reload must already compare with the reloaded content.
    { immediate: true, flush: 'sync' },
  )

  const originalRequest = content.request
  content.request = async (method = 'save', values = {}, env) => {
    const knownValues = savedValues
    if (method !== 'save' || !knownValues || !content.isCurrent(env)) {
      return originalRequest.call(content, method, values, env)
    }

    // The server takes the other fields from the content it holds.
    const changedValues: Record<string, unknown> = {}
    // Kirby's fields change a list or an object in place, also while the request runs.
    const sentValues = new Map<string, string>()

    for (const [field, value] of Object.entries(values)) {
      const sentValue = JSON.stringify(value)

      if (knownValues.get(field) !== sentValue) {
        changedValues[field] = value
        sentValues.set(field, sentValue)
        // The server may have written a save that fails or is aborted.
        knownValues.delete(field)
      }
    }

    const response = await originalRequest.call(content, method, changedValues, env)

    for (const [field, sentValue] of sentValues) {
      knownValues.set(field, sentValue)
    }

    return response
  }

  for (const action of ['publish', 'discard'] as const) {
    const originalAction = content[action] as (...args: unknown[]) => Promise<void>
    content[action] = async (...args: unknown[]) => {
      if (await hasAgentWritten(panel, modelPath).catch(() => false)) {
        await reloadView(panel)
        // The reload closes the discard confirmation, and its overlay reports
        // the close a task later, which would also close the error dialog.
        await new Promise((resolve) => setTimeout(resolve))
        throw new Error(panel.t('johannschopplich.copilot.agents.reloaded.instead'))
      }

      return originalAction.apply(content, args)
    }
  }
}

function reloadOnAgentWrites(panel: Panel, modelPath: Readonly<Ref<string | undefined>>) {
  // Returning to a tab fires both events.
  let pendingCheck: Promise<void> | undefined

  function check() {
    pendingCheck ??= reloadIfWritten(panel, modelPath).finally(() => {
      pendingCheck = undefined
    })
  }

  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
  setInterval(check, CHECK_INTERVAL_MS)
}

async function reloadIfWritten(panel: Panel, modelPath: Readonly<Ref<string | undefined>>) {
  const { lock } = panel.view.props

  if (
    document.visibilityState !== 'visible' ||
    !lock ||
    !panel.view.timestamp ||
    panel.content.isProcessing ||
    // Saving would reopen Kirby's lock dialog on every check.
    panel.content.isLocked() ||
    // `isLocked()` misses a newer lock until its dialog closes.
    panel.dialog.isOpen
  ) {
    return
  }

  try {
    if (
      (await hasAgentWritten(panel, modelPath)) &&
      (await reloadView(panel, { shouldReloadOnlyWhenSaved: true }))
    ) {
      panel.notification.info(panel.t('johannschopplich.copilot.agents.reloaded'))
    }
  } catch {
    // The next check tries again.
  }
}

async function hasAgentWritten(panel: Panel, modelPath: Readonly<Ref<string | undefined>>) {
  const { writtenAt } = await panel.api.get<{ writtenAt: number | null }>(
    PLUGIN_AGENTS_LAST_WRITE_API_ROUTE,
    {
      model: modelPath.value,
      language: panel.language.code ?? undefined,
    },
    { silent: true },
  )

  // Both timestamps are server time in milliseconds.
  return writtenAt !== null && writtenAt > (panel.view.timestamp ?? 0)
}

/** Saves what the editor typed so far, then reloads the view. */
async function reloadView(panel: Panel, { shouldReloadOnlyWhenSaved = false } = {}) {
  const isSaved = await panel.content.update()
  if (!isSaved && shouldReloadOnlyWhenSaved) return false

  await panel.view.reload()
  // A save queued while the view reloaded still holds the form from before.
  panel.content.cancelSaving()
  return true
}
