<script setup lang="ts">
import type { EditorView } from 'prosemirror-view'
import type { EditorModule } from '../../utils/editor'
import type { SkillSuggestState } from './plugins/skill-suggest'
import { generateRandomId } from 'utilful'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { filterSkills, useSkills } from '../../composables/skills'
import { loadEditorModule } from '../../utils/editor'
import SkillSuggestDropdown from './SkillSuggestDropdown.vue'

const props = defineProps({
  value: {
    type: String,
    required: true,
  },
  placeholder: {
    type: String,
    default: '',
  },
  autofocus: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits<{
  (event: 'input', value: string): void
  (event: 'submit'): void
  (event: 'keydown', payload: KeyboardEvent): void
}>()

const editorElement = ref<HTMLDivElement>()
let loadedEditor:
  | {
      editorModule: EditorModule
      view: EditorView
      placeholderPlugin: ReturnType<EditorModule['createPlaceholderPlugin']>
    }
  | undefined
let isUpdatingFromProp = false

const listboxId = `k-copilot-skill-suggest-${generateRandomId(8)}`

const { skills, hasSkill } = useSkills()
const suggestState = ref<SkillSuggestState>({ isOpen: false })
const isFocused = ref(false)

const filteredSkills = computed(() =>
  suggestState.value.isOpen ? filterSkills(skills.value, suggestState.value.query) : [],
)

onMounted(async () => {
  const editorModule = await loadEditorModule()
  // The composer may close while the asset loads.
  if (!editorElement.value) return

  const {
    createDocFromText,
    createEditorPlugins,
    createPlaceholderPlugin,
    EditorState,
    EditorView,
    getPlainText,
    TextSelection,
  } = editorModule
  const placeholderPlugin = createPlaceholderPlugin(props.placeholder)

  const doc = createDocFromText(props.value)
  const state = EditorState.create({
    doc,
    selection: TextSelection.atEnd(doc),
    plugins: createEditorPlugins({
      onSubmit: () => emit('submit'),
      onKeydown: (event) => emit('keydown', event),
      placeholderPlugin,
      skills: {
        has: hasSkill,
        suggest: {
          onStateChange: onSuggestStateChange,
          onCommit: onSuggestCommit,
          getOptionCount: (query) => filterSkills(skills.value, query).length,
          listboxId,
        },
      },
    }),
  })

  const view = new EditorView(editorElement.value, {
    state,
    dispatchTransaction(tr) {
      if (!loadedEditor) return
      const newState = view.state.apply(tr)
      view.updateState(newState)

      if (tr.docChanged && !isUpdatingFromProp) {
        emit('input', getPlainText(newState))
      }
    },
  })

  loadedEditor = { editorModule, view, placeholderPlugin }

  view.dom.addEventListener('focus', onEditorFocus)
  view.dom.addEventListener('blur', onEditorBlur)

  if (props.autofocus) focus()

  window.addEventListener('scroll', onViewportChange, true)
  window.addEventListener('resize', onViewportChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onViewportChange, true)
  window.removeEventListener('resize', onViewportChange)
  loadedEditor?.view.dom.removeEventListener('focus', onEditorFocus)
  loadedEditor?.view.dom.removeEventListener('blur', onEditorBlur)
  loadedEditor?.view.destroy()
  loadedEditor = undefined
})

// Sync external value changes into ProseMirror.
watch(
  () => props.value,
  (newValue) => {
    if (!loadedEditor) return
    const { editorModule, view } = loadedEditor
    const { createDocFromText, getPlainText, TextSelection } = editorModule
    const currentText = getPlainText(view.state)
    if (currentText === newValue) return

    isUpdatingFromProp = true
    const doc = createDocFromText(newValue)
    const tr = view.state.tr
      .replaceWith(0, view.state.doc.content.size, doc.content)
      .setMeta('addToHistory', false)
    const clampedPosition = Math.min(view.state.selection.head, tr.doc.content.size)
    tr.setSelection(TextSelection.near(tr.doc.resolve(clampedPosition)))
    view.dispatch(tr)
    isUpdatingFromProp = false
  },
)

watch(
  () => props.placeholder,
  (newPlaceholder) => {
    if (!loadedEditor) return
    loadedEditor.placeholderPlugin.setPlaceholder(newPlaceholder)
    loadedEditor.view.dispatch(loadedEditor.view.state.tr)
  },
)

// Skills load asynchronously – repaint token decorations when they arrive.
watch(skills, () => loadedEditor?.view.dispatch(loadedEditor.view.state.tr))

function onViewportChange() {
  if (!loadedEditor || !suggestState.value.isOpen) return
  suggestState.value = {
    ...suggestState.value,
    ...loadedEditor.editorModule.computeDropdownPosition(
      loadedEditor.view,
      suggestState.value.from,
    ),
  }
}

function onEditorFocus() {
  isFocused.value = true
}

function onEditorBlur() {
  if (!document.hasFocus()) return
  isFocused.value = false
}

function onSuggestStateChange(next: SkillSuggestState) {
  suggestState.value = next
}

function onSuggestCommit(index: number) {
  const skill = filteredSkills.value[index]
  if (!loadedEditor || !skill) return
  loadedEditor.editorModule.commitSkillSuggestion(loadedEditor.view, skill.id)
}

function onDropdownSelect(id: string) {
  loadedEditor?.editorModule.commitSkillSuggestion(loadedEditor.view, id)
}

function onDropdownHover(index: number) {
  loadedEditor?.editorModule.setSkillSuggestSelectedIndex(loadedEditor.view, index)
}

function insertAtCursor(textToInsert: string) {
  if (!loadedEditor) return
  const { view } = loadedEditor
  const { from, to } = view.state.selection
  const tr = view.state.tr.insertText(textToInsert, from, to).scrollIntoView()
  view.dispatch(tr)
  view.focus()
}

function getCursorOffset(): number {
  if (!loadedEditor) return 0
  const { view } = loadedEditor
  const { head } = view.state.selection
  return view.state.doc.textBetween(0, head, '\n').length
}

function focus() {
  if (!loadedEditor) return
  const { editorModule, view } = loadedEditor
  const { doc } = view.state
  const tr = view.state.tr.setSelection(editorModule.TextSelection.atEnd(doc))
  view.dispatch(tr)
  view.focus()
}

defineExpose({
  insertAtCursor,
  getCursorOffset,
  focus,
})
</script>

<template>
  <div class="k-copilot-prompt-editor-root">
    <div ref="editorElement" class="k-copilot-prompt-editor" />
    <SkillSuggestDropdown
      v-if="suggestState.isOpen && isFocused && filteredSkills.length > 0"
      :skills="filteredSkills"
      :selected-index="suggestState.selectedIndex"
      :top="suggestState.top"
      :bottom="suggestState.bottom"
      :left="suggestState.left"
      :anchor-in-token="suggestState.query.length > 0"
      :listbox-id="listboxId"
      @select="onDropdownSelect"
      @hover="onDropdownHover"
    />
  </div>
</template>

<style>
.k-copilot-prompt-editor {
  min-height: calc(1.5em * 3 + 1rem);
}

.k-copilot-prompt-editor .ProseMirror {
  padding: var(--spacing-2);
  line-height: 1.5;
  outline: none;
  min-height: calc(1.5em * 3 + 1rem);
  white-space: pre-wrap;
  overflow-wrap: break-word;
}

.k-copilot-prompt-has-placeholder {
  position: relative;
}

.k-copilot-prompt-has-placeholder::before {
  content: attr(data-placeholder);
  color: var(--color-text-dimmed);
  pointer-events: none;
  position: absolute;
}

[class*='k-copilot-token-'] {
  border-radius: var(--rounded-xs);
  padding-inline: var(--spacing-1);
}

.k-copilot-token-placeholder {
  color: light-dark(var(--color-purple-800), var(--color-purple-900));
  background: var(--color-purple-300);
}

.k-copilot-token-page-ref {
  color: light-dark(var(--color-blue-800), var(--color-blue-900));
  background: var(--color-blue-300);
}

.k-copilot-token-skill-ref {
  color: light-dark(var(--color-green-800), var(--color-green-900));
  background: var(--color-green-300);
}

.k-copilot-token-skill-ref-unknown {
  color: light-dark(var(--color-red-800), var(--color-red-900));
  background: var(--color-red-300);
  text-decoration: line-through;
}
</style>
