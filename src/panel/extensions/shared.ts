import type { SessionSink } from '../composables'
import type { ActiveField, InsertMode, OutputFormat } from '../types'
import { usePanel } from 'kirbyuse'
import { watch } from 'vue'
import { ensurePlaygroundApiKey, openComposer, startSession } from '../composables'
import { getFieldPath } from '../utils'

export function composeTextForField(
  selection: string | undefined,
  {
    createSink,
    responseFormat = 'text',
  }: {
    createSink: (insertMode: InsertMode) => SessionSink
    responseFormat?: OutputFormat
  },
) {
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

  openComposer({
    selection,
    activeField,
    onFirstPrompt({ insertMode }) {
      const session = startSession({
        sink: createSink(selection && insertMode === 'replace' ? 'replace' : 'append'),
        streamOptions: { selection, responseFormat },
      })

      if (activeField) {
        watch(session.isRunning, (isRunning) => {
          if (isRunning) activeField.element.dataset.copilot = 'generating'
          else delete activeField.element.dataset.copilot
        })
      }

      return session
    },
  })
}

function getActiveField(): ActiveField | undefined {
  const focusedElement = document.activeElement
  if (!(focusedElement instanceof HTMLElement)) return

  const field = focusedElement.closest<HTMLElement>('.k-field')
  if (!field) return

  return {
    // A block's writer has no input of its own around it.
    element: focusedElement.closest<HTMLElement>('.k-input, .k-block') ?? field,
    // A block preview's input sits inside the blocks field's `.k-field`, so the
    // path starts at the input.
    path: getFieldPath(focusedElement, usePanel().drawer.props?.tabs),
  }
}
