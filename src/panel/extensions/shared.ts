import type { SessionSink } from '../composables'
import type { ActiveField, InsertMode, OutputFormat } from '../types'
import { usePanel } from 'kirbyuse'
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
