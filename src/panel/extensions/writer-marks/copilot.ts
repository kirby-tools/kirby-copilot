import type { WriterMarkExtension } from 'kirby-types'
import { usePanel } from 'kirbyuse'
import { createWriterRangeSink } from '../range-sinks'
import { composeTextForField } from '../shared'

interface CopilotMark extends WriterMarkExtension {
  _openComposer: () => void
}

export const copilot: CopilotMark = {
  get name() {
    return 'copilot'
  },

  get button() {
    return {
      icon: 'sparkling',
      label: usePanel().t('johannschopplich.copilot.label'),
    }
  },

  commands(this: CopilotMark) {
    return () => this._openComposer()
  },

  keys(this: CopilotMark) {
    return {
      'Mod-.': () => {
        this._openComposer()
        return true
      },
    }
  },

  _openComposer(this: CopilotMark) {
    const editor = this.editor!
    const { from, to } = editor.state.selection

    let currentSelection = ''
    if (from !== to) {
      const fragment = editor.state.doc.slice(from, to).content
      currentSelection = normalizeHtmlToRichText(editor.getHTML(fragment))
    }

    // Clear the DOM selection before the composer opens, like Kirby's link
    // dialog (getkirby/kirby#8288): Chromium crashes when a scrollable modal
    // dialog opens over a live editor selection. The sink reads the editor
    // state selection, which stays intact.
    // TODO: Remove once Chromium fixes the underlying crash.
    window.getSelection()?.removeAllRanges()

    composeTextForField(currentSelection, {
      responseFormat: 'rich-text',
      createSink: (insertMode) => createWriterRangeSink({ editor, insertMode }),
    })
  },
}

function normalizeHtmlToRichText(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/^<p>|<\/p>$/gi, '')
}
