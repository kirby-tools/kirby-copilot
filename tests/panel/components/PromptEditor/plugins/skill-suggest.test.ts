import type { Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { EditorState } from 'prosemirror-state'
import { describe, expect, it, vi } from 'vitest'
import {
  createDocFromText,
  getPlainText,
} from '../../../../../src/panel/components/PromptEditor/editor'
import {
  commitSkillSuggestion,
  createSkillSuggestPlugin,
} from '../../../../../src/panel/components/PromptEditor/plugins/skill-suggest'

function createHeadlessEditor({ optionCount = 1 } = {}) {
  let state = EditorState.create({
    doc: createDocFromText(''),
    plugins: [
      createSkillSuggestPlugin({
        onStateChange: () => {},
        onCommit: () => {},
        getOptionCount: () => optionCount,
      }),
    ],
  })

  const view = {
    get state() {
      return state
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr)
    },
    focus() {},
  } as unknown as EditorView

  return {
    view,
    getText: () => getPlainText(view.state),
    type(text: string) {
      view.dispatch(view.state.tr.insertText(text))
    },
    escapeReachesHolder() {
      const event = { key: 'Escape', stopPropagation: vi.fn() }
      const plugin = view.state.plugins[0]!
      plugin.props.handleKeyDown!.call(plugin, view, event as unknown as KeyboardEvent)
      return event.stopPropagation.mock.calls.length === 0
    },
  }
}

describe('commitSkillSuggestion', () => {
  it('replaces the typed trigger with the reference token and a trailing space', () => {
    const editor = createHeadlessEditor()
    editor.type('Write a headline @skill://br')

    commitSkillSuggestion(editor.view, 'brand-voice')

    expect(editor.getText()).toBe('Write a headline @skill://brand-voice ')
  })
})

describe('escape', () => {
  it('closes the suggestions and nothing that holds the editor', () => {
    const editor = createHeadlessEditor()
    editor.type('Write a headline @skill://br')

    expect(editor.escapeReachesHolder()).toBe(false)
    expect(editor.escapeReachesHolder()).toBe(true)
  })

  it('reaches what holds the editor when no skill matches', () => {
    const editor = createHeadlessEditor({ optionCount: 0 })
    editor.type('Write a headline @skill://zzz')

    expect(editor.escapeReachesHolder()).toBe(true)
  })
})
