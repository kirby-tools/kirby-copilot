import type { KirbyFieldProps } from 'kirby-types'
import type { SessionSink } from '../composables'
import type { ActiveField, InsertMode, OutputFormat } from '../types'
import { usePanel } from 'kirbyuse'
import { ensurePlaygroundApiKey, openComposer, startSession, useModelFields } from '../composables'
import { findFieldDefinition, getFieldPath } from '../utils'

export async function composeTextForField(
  selection: string | undefined,
  {
    createSink,
    responseFormat = 'text',
  }: {
    createSink: (insertMode: InsertMode) => SessionSink
    responseFormat?: OutputFormat
  },
) {
  const panel = usePanel()
  const activeField = getActiveField()

  if (import.meta.env.DEV) {
    // eslint-disable-next-line no-console
    console.log('Generating text for field:', {
      selection,
      activeField,
      responseFormat,
    })
  }

  if (!ensurePlaygroundApiKey()) return

  const viewPath = panel.view.path
  const languageCode = panel.language.code
  const userPrompt = activeField?.path ? await getPredefinedPrompt(activeField.path) : undefined

  if (
    panel.view.path !== viewPath ||
    panel.language.code !== languageCode ||
    activeField?.element.isConnected === false
  ) {
    return
  }

  // Chromium crashes when a scrollable modal dialog opens over a live editor
  // selection; Kirby's link dialog clears it too (getkirby/kirby#8288). No sink
  // reads the DOM selection.
  // TODO: Remove once Chromium fixes the underlying crash.
  window.getSelection()?.removeAllRanges()

  openComposer({
    selection,
    activeField,
    userPrompt,
    onFirstPrompt({ insertMode }) {
      return startSession({
        sink: createSink(selection && insertMode === 'replace' ? 'replace' : 'append'),
        streamOptions: { selection, responseFormat },
      })
    },
  })
}

function getActiveField(): ActiveField | undefined {
  const focusedElement = document.activeElement
  if (!(focusedElement instanceof HTMLElement)) return

  // A block's writer has no field of its own around it.
  const element = focusedElement.closest<HTMLElement>('.k-field, .k-block-container')
  if (!element) return

  return {
    element,
    // A block preview's input sits inside the blocks field's `.k-field`, so the
    // path starts at the input.
    path: getFieldPath(focusedElement, usePanel().drawer.props?.tabs),
  }
}

async function getPredefinedPrompt(path: string) {
  // A failed load still opens the composer.
  const fields = await useModelFields()
    .getModelFields()
    .catch(() => [])
  const fieldDefinition = findFieldDefinition(fields, path) as
    | (KirbyFieldProps & { copilot?: { userPrompt?: unknown } })
    | undefined
  const userPrompt = fieldDefinition?.copilot?.userPrompt

  return typeof userPrompt === 'string' ? userPrompt : undefined
}
