import type { EditorState, Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { Plugin, PluginKey } from 'prosemirror-state'
import { createSkillTriggerRegex } from '../../../utils/skill-tokens'

const DROPDOWN_MAX_HEIGHT_PX = 256 // Keep in sync with the dropdown's `kai-max-h-[16rem]`.
const VIEWPORT_SAFE_SPACE_PX = 10

export type DropdownPosition =
  | { top: number; bottom: null; left: number }
  | { top: null; bottom: number; left: number }

export type SkillSuggestState =
  | { isOpen: false }
  | ({
      isOpen: true
      query: string
      from: number
      selectedIndex: number
    } & DropdownPosition)

export interface SkillSuggestHandlers {
  onStateChange: (state: SkillSuggestState) => void
  onCommit: (index: number) => void
  getOptionCount: (query: string) => number
  /**
   * ID of the dropdown's listbox, which turns on the ARIA combobox attributes
   * on the editor DOM.
   */
  listboxId?: string
}

interface SkillSuggestPluginState {
  isOpen: boolean
  query: string
  from: number
  to: number
  selectedIndex: number
}

type SkillSuggestMeta =
  | { type: 'dismiss' }
  | { type: 'moveSelection'; delta: 1 | -1 }
  | { type: 'setSelectedIndex'; index: number }

const EMPTY_PLUGIN_STATE: SkillSuggestPluginState = {
  isOpen: false,
  query: '',
  from: 0,
  to: 0,
  selectedIndex: 0,
}

const skillSuggestPluginKey = new PluginKey<SkillSuggestPluginState>('skill-suggest')

function setSkillSuggestMeta(tr: Transaction, meta: SkillSuggestMeta) {
  tr.setMeta(skillSuggestPluginKey, meta)
  return tr
}

/**
 * Commits a typeahead pick: replaces the matched range with `@skill://<id>`
 * plus a trailing space (matching the page picker's insertion, so typing
 * continues naturally) and dismisses the dropdown. The dismiss meta
 * short-circuits the apply function so the just-inserted token isn't
 * immediately re-detected as a fresh trigger on the same tick.
 */
export function commitSkillSuggestion(view: EditorView, id: string) {
  const state = skillSuggestPluginKey.getState(view.state)
  if (!state?.isOpen) return

  const tr = view.state.tr.insertText(`@skill://${id} `, state.from, state.to)
  setSkillSuggestMeta(tr, { type: 'dismiss' })
  view.dispatch(tr)
  view.focus()
}

export function setSkillSuggestSelectedIndex(view: EditorView, index: number) {
  const state = skillSuggestPluginKey.getState(view.state)
  if (!state || state.selectedIndex === index) return

  view.dispatch(setSkillSuggestMeta(view.state.tr, { type: 'setSelectedIndex', index }))
}

function detectSkillSuggestion(
  state: EditorState,
): Pick<SkillSuggestPluginState, 'isOpen' | 'query' | 'from' | 'to'> {
  const { selection, doc } = state
  if (!selection.empty) return { isOpen: false, query: '', from: 0, to: 0 }

  const cursorPosition = selection.head
  const $pos = doc.resolve(cursorPosition)
  const blockStart = $pos.start()
  const textBefore = doc.textBetween(blockStart, cursorPosition, '\n')

  const match = textBefore.match(createSkillTriggerRegex())
  if (!match) return { isOpen: false, query: '', from: 0, to: 0 }

  return {
    isOpen: true,
    query: match[1] ?? '',
    from: cursorPosition - match[0].length,
    to: cursorPosition,
  }
}

export function createSkillSuggestPlugin(handlers: SkillSuggestHandlers) {
  return new Plugin<SkillSuggestPluginState>({
    key: skillSuggestPluginKey,
    state: {
      init: () => EMPTY_PLUGIN_STATE,
      apply(tr, pluginState, _oldState, newState) {
        const meta = tr.getMeta(skillSuggestPluginKey) as SkillSuggestMeta | undefined

        if (meta) {
          switch (meta.type) {
            case 'dismiss':
              return EMPTY_PLUGIN_STATE
            case 'moveSelection': {
              const count = handlers.getOptionCount(pluginState.query)
              if (count === 0) return pluginState
              return {
                ...pluginState,
                selectedIndex: (pluginState.selectedIndex + meta.delta + count) % count,
              }
            }
            case 'setSelectedIndex': {
              const count = handlers.getOptionCount(pluginState.query)
              if (count === 0) return pluginState
              return {
                ...pluginState,
                selectedIndex: Math.max(0, Math.min(meta.index, count - 1)),
              }
            }
            default: {
              const _exhaustive: never = meta
              void _exhaustive
            }
          }
        }

        const trigger = detectSkillSuggestion(newState)

        // Suppress when there's no trigger, or a pure cursor movement landed
        // on an existing trigger (so cursor-into-existing-token doesn't pop).
        const shouldSuppress = !trigger.isOpen || (!pluginState.isOpen && !tr.docChanged)

        if (shouldSuppress) {
          return EMPTY_PLUGIN_STATE
        }

        const shouldResetIndex = !pluginState.isOpen || trigger.query !== pluginState.query

        return {
          ...trigger,
          selectedIndex: shouldResetIndex ? 0 : pluginState.selectedIndex,
        }
      },
    },
    props: {
      handleKeyDown(view, event) {
        // Let IME candidate selection own Enter/Arrow keys during composition.
        if (event.isComposing) return false

        const state = skillSuggestPluginKey.getState(view.state)
        if (!state?.isOpen) return false

        if (event.key === 'Escape') {
          // Whatever holds the editor would take Escape as its own close request.
          if (handlers.getOptionCount(state.query) > 0) event.stopPropagation()
          dismissSkillSuggestion(view)
          return true
        }

        if (handlers.getOptionCount(state.query) === 0) return false

        if (event.key === 'ArrowDown') {
          view.dispatch(
            setSkillSuggestMeta(view.state.tr, {
              type: 'moveSelection',
              delta: 1,
            }),
          )
          return true
        }
        if (event.key === 'ArrowUp') {
          view.dispatch(
            setSkillSuggestMeta(view.state.tr, {
              type: 'moveSelection',
              delta: -1,
            }),
          )
          return true
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          handlers.onCommit(state.selectedIndex)
          return true
        }
        return false
      },
      attributes(state) {
        if (!handlers.listboxId) return {}

        const pluginState = skillSuggestPluginKey.getState(state)
        const isOpen = !!pluginState?.isOpen && handlers.getOptionCount(pluginState.query) > 0
        const ariaAttributes: Record<string, string> = {
          'aria-autocomplete': 'list',
          'aria-expanded': isOpen ? 'true' : 'false',
        }

        if (isOpen) {
          ariaAttributes['aria-controls'] = handlers.listboxId
          ariaAttributes['aria-activedescendant'] =
            `${handlers.listboxId}-opt-${pluginState.selectedIndex}`
        }

        return ariaAttributes
      },
    },
    view() {
      return {
        update(view, previousEditorState) {
          // Skip during IME composition to avoid mid-character triggers.
          if (view.composing) return

          const state = skillSuggestPluginKey.getState(view.state)
          if (!state) return

          const previousPluginState = skillSuggestPluginKey.getState(previousEditorState)
          if (
            previousPluginState &&
            previousPluginState.isOpen === state.isOpen &&
            previousPluginState.from === state.from &&
            previousPluginState.query === state.query &&
            previousPluginState.selectedIndex === state.selectedIndex
          ) {
            return
          }

          if (!state.isOpen) {
            handlers.onStateChange({ isOpen: false })
            return
          }

          handlers.onStateChange({
            isOpen: true,
            query: state.query,
            from: state.from,
            selectedIndex: state.selectedIndex,
            ...computeDropdownPosition(view, state.from),
          })
        },
      }
    },
  })
}

export function computeDropdownPosition(view: EditorView, from: number): DropdownPosition {
  const triggerCoordinates = view.coordsAtPos(from)
  const isOverflowingBelow =
    triggerCoordinates.bottom + DROPDOWN_MAX_HEIGHT_PX > window.innerHeight - VIEWPORT_SAFE_SPACE_PX
  const hasRoomAbove = triggerCoordinates.top - DROPDOWN_MAX_HEIGHT_PX > VIEWPORT_SAFE_SPACE_PX
  const shouldFlipUp = isOverflowingBelow && hasRoomAbove

  return shouldFlipUp
    ? {
        top: null,
        bottom: window.innerHeight - triggerCoordinates.top,
        left: triggerCoordinates.left,
      }
    : { top: triggerCoordinates.bottom, bottom: null, left: triggerCoordinates.left }
}

function dismissSkillSuggestion(view: EditorView) {
  const state = skillSuggestPluginKey.getState(view.state)
  if (!state?.isOpen) return

  view.dispatch(setSkillSuggestMeta(view.state.tr, { type: 'dismiss' }))
}
