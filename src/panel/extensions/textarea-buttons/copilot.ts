import type { TextareaButton, TextareaToolbarContext } from 'kirby-types'
import { usePanel } from 'kirbyuse'
import { createTextareaRangeSink } from '../range-sinks'
import { composeTextForField } from '../shared'

export const copilot: TextareaButton = {
  icon: 'sparkling',
  get label() {
    return usePanel().t('johannschopplich.copilot.label')
  },
  shortcut: '.',

  click(this: TextareaToolbarContext) {
    let currentSelection = ''
    let textarea: HTMLTextAreaElement | undefined
    let selectionRange = { start: 0, end: 0 }

    // The `insert` command is the toolbar's only way to the input: read the
    // selection and write it back unchanged.
    this.command('insert', (input: HTMLTextAreaElement, selection: string) => {
      currentSelection = selection
      textarea = input
      selectionRange = { start: input.selectionStart, end: input.selectionEnd }
      return selection
    })

    if (!textarea) return
    const input = textarea

    composeTextForField(currentSelection, {
      responseFormat: 'markdown',
      createSink: (insertMode) =>
        createTextareaRangeSink({ input, selection: selectionRange, insertMode }),
    })
  },
}
