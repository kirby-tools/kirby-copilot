import type { WriterEditor } from 'kirby-types'
import type { Slice } from 'prosemirror-model'
import type { SessionSink } from '../composables'
import type { InsertMode } from '../types'
import type { EditorModule } from '../utils/editor'
import { loadEditorModule } from '../utils/editor'

/**
 * Creates the sink over the range of a writer field that a session's results
 * replace: the selection in replace mode, the cursor behind it otherwise.
 */
export function createWriterRangeSink({
  editor,
  insertMode,
}: {
  editor: WriterEditor
  insertMode: InsertMode
}): SessionSink {
  const { selection, doc } = editor.view.state
  let from = insertMode === 'replace' ? selection.from : selection.to
  let to = selection.to
  const baseSlice = doc.slice(from, to)
  const prefix = insertMode === 'append' && !selection.empty ? ' ' : ''
  let isRendering = false

  // Follows the response format `rich-text`: paragraphs split by blank lines,
  // inline formatting as HTML.
  function toSlice(text: string, { DOMParser }: EditorModule): Slice {
    const html = editor.options.inline
      ? text.replace(/\n/g, '<br>')
      : text
          .split(/\n{2,}/)
          .filter(Boolean)
          .map((paragraph) => `<p>${paragraph.replace(/\n/g, '<br>')}</p>`)
          .join('')
    // Match Kirby's pattern: https://github.com/getkirby/kirby/blob/42cd286dab62d87a331e53abfe103e4fba118dd6/panel/src/components/Forms/Writer/Editor.js#L100
    const element = new window.DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body
      .firstElementChild!

    return DOMParser.fromSchema(editor.schema).parseSlice(element)
  }

  return {
    async render(result) {
      // Loaded before the state is read, so no edit slips in between.
      const editorModule = await loadEditorModule()
      const slice = result === undefined ? baseSlice : toSlice(String(result), editorModule)
      const transaction = editor.view.state.tr.replaceRange(from, to, slice)
      // Parsing collapses a leading space, so the one that sets a result apart
      // from the selection goes in on its own.
      if (prefix && result !== undefined) transaction.insertText(prefix, from)
      // ProseMirror may widen the replaced range to whole nodes.
      from = transaction.mapping.map(from, -1)
      to = transaction.mapping.map(to, 1)

      isRendering = true
      editor.view.dispatch(transaction)
      isRendering = false
    },
    // Any other change moves the text the range points at.
    watchManualEdits(end) {
      const onUpdate = () => {
        if (!isRendering) end()
      }
      editor.on('update', onUpdate)
      return () => editor.off('update', onUpdate)
    },
  }
}

/**
 * Creates the sink over the range of a textarea that a session's results
 * replace: the selection in replace mode, the cursor behind it otherwise.
 */
export function createTextareaRangeSink({
  input,
  selection,
  insertMode,
}: {
  input: HTMLTextAreaElement
  /** Selection when the button was clicked; the composer's focus collapses it. */
  selection: { start: number; end: number }
  insertMode: InsertMode
}): SessionSink {
  const from = insertMode === 'replace' ? selection.start : selection.end
  let to = selection.end
  const baseText = input.value.slice(from, to)
  const prefix = insertMode === 'append' && selection.start !== selection.end ? ' ' : ''

  return {
    render(result) {
      const text = result === undefined ? baseText : prefix + String(result)
      input.setRangeText(text, from, to, 'end')
      to = from + text.length
      // Kirby's textarea reads its value on `input`.
      input.dispatchEvent(new Event('input', { bubbles: true }))
    },
    // Any other change moves the text the range points at.
    watchManualEdits(end) {
      const onInput = (event: Event) => {
        if (event.isTrusted) end()
      }
      input.addEventListener('input', onInput)
      return () => input.removeEventListener('input', onInput)
    },
  }
}
