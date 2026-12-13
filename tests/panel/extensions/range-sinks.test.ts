// @vitest-environment happy-dom
import type { WriterEditor } from 'kirby-types'
import { Schema } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { expect, it, vi } from 'vitest'
import { createWriterRangeSink } from '../../../src/panel/extensions/range-sinks'

vi.mock('../../../src/panel/utils/editor', () => ({
  loadEditorModule: () => import('../../../src/assets/editor'),
}))

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      content: 'inline*',
      group: 'block',
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0] as const,
    },
    text: { group: 'inline' },
  },
})

function createEditor(text: string, selection: { from: number; to: number }) {
  let state = EditorState.create({
    doc: schema.node('doc', null, [schema.node('paragraph', null, [schema.text(text)])]),
  })
  state = state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, selection.from, selection.to)),
  )

  return {
    schema,
    options: { inline: false },
    view: {
      get state() {
        return state
      },
      dispatch(transaction: Parameters<EditorState['apply']>[0]) {
        state = state.apply(transaction)
      },
    },
  } as unknown as WriterEditor
}

it('createWriterRangeSink sets a result apart from the selection it is appended to', async () => {
  const editor = createEditor('Hello world', { from: 1, to: 6 })
  const sink = createWriterRangeSink({ editor, insertMode: 'append' })

  await sink.render('there', { isFinal: true })

  expect(editor.view.state.doc.textContent).toBe('Hello there world')
})
