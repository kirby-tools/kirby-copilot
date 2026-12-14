// @vitest-environment happy-dom
import type { WriterEditor } from 'kirby-types'
import { Schema } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { expect, it, vi } from 'vitest'
import {
  createTextareaRangeSink,
  createWriterRangeSink,
} from '../../../src/panel/extensions/range-sinks'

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

it.each([
  { name: 'behind a sentence', text: 'Hello.', cursor: 7, expected: 'Hello. there' },
  { name: 'behind a space', text: 'Hello ', cursor: 7, expected: 'Hello there' },
  { name: 'at the start of a paragraph', text: 'Hello', cursor: 1, expected: 'thereHello' },
])(
  'createWriterRangeSink sets a result at the cursor apart from the text before it: $name',
  async ({ text, cursor, expected }) => {
    const editor = createEditor(text, { from: cursor, to: cursor })
    const sink = createWriterRangeSink({ editor, insertMode: 'append' })

    await sink.render('there', { isFinal: true })

    expect(editor.view.state.doc.textContent).toBe(expected)
  },
)

it.each([
  { name: 'behind a sentence', text: 'Hello.', expected: 'Hello. there' },
  { name: 'behind a line break', text: 'Hello.\n', expected: 'Hello.\nthere' },
  { name: 'in an empty textarea', text: '', expected: 'there' },
])(
  'createTextareaRangeSink sets a result at the cursor apart from the text before it: $name',
  ({ text, expected }) => {
    const input = document.createElement('textarea')
    input.value = text
    const sink = createTextareaRangeSink({
      input,
      selection: { start: text.length, end: text.length },
      insertMode: 'append',
    })

    sink.render('there', { isFinal: true })

    expect(input.value).toBe(expected)
  },
)
