<script setup lang="ts">
import type { KirbyFieldProps } from 'kirby-types'
import type { PropType } from 'vue'
import type { ComposerRequest, Session } from '../composables'
import type { PlaceholderField } from '../types'
import { useLicenseStatus } from '@kirby-tools/licensing'
import { LicensingButtonGroup } from '@kirby-tools/licensing/components'
import { usePanel } from 'kirbyuse'
import { TEMPLATE_PLACEHOLDER_RE } from 'utilful'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  activeSession,
  closeComposer,
  composerRequest,
  useComposerState,
  useFilePreviews,
  useGenerationHistory,
  useModelFields,
  usePluginContext,
  usePromptTemplates,
  useSkills,
  useTemplateDialogs,
} from '../composables'
import { SUPPORTED_FILE_MIME_TYPES } from '../constants'
import {
  createContentContext,
  findFieldDefinition,
  openFilePicker,
  resolvePlaceholders,
} from '../utils'
import { createComposerLabels, createInsertOptions, createSessionBarLabels } from '../utils/labels'
import { insertRefToken } from '../utils/reference-tokens'
import PromptEditor from './PromptEditor/PromptEditor.vue'
import ComposerBody from './Ui/ComposerBody.vue'
import SessionBar from './Ui/SessionBar.vue'

const props = defineProps({
  request: {
    type: Object as PropType<ComposerRequest>,
    required: true,
  },
})

const panel = usePanel()
const { lastPrompt, currentIndex, addToHistory, navigateHistory, getRecentEntries } =
  useGenerationHistory()
const { allTemplates, templates, setConfigTemplates } = usePromptTemplates()
const { setConfigSkills } = useSkills()
const { openSaveTemplateDialog, openEditTemplatesDialog } = useTemplateDialogs()
const { getModelFields } = useModelFields()
const contentContext = createContentContext()

const { prompt, files, selectedFieldNames, insertOption, predefinePrompt } = useComposerState()
const filePreviews = useFilePreviews(files)

const dialogElement = ref<HTMLDialogElement>()
const openerElement = document.activeElement
const editorComponent = ref<InstanceType<typeof PromptEditor>>()
// The first prompt is written over a dimmed page; its run hands the page back.
const isModal = ref(!props.request.session)
const session = shallowRef<Session | undefined>(props.request.session)
const hasLicenseButtons = !__PLAYGROUND__
const { licenseStatus, licenseDialog } = useLicenseStatus({
  pluginId: 'copilot',
  resolveContext: usePluginContext,
})

const modelFields = ref<KirbyFieldProps[]>([...(props.request.fields ?? [])])
const placeholderSearch = ref('')

const labels = createComposerLabels(panel.t)
const sessionBarLabels = createSessionBarLabels(panel.t)

const selectionInsertOptions = createInsertOptions(panel.t)
const isFieldGenerationMode = computed(
  () => props.request.fields !== undefined && props.request.fields.length > 0,
)
const hasResults = computed(() => (session.value?.results.value.length ?? 0) > 0)
const isRunning = computed(() => session.value?.isRunning.value ?? false)
// With the original on screen, a prompt starts over as a first prompt; one
// written during a run revises its result.
const isRevising = computed(() => (session.value?.index.value ?? -1) >= 0 || isRunning.value)
const sessionBarResult = computed(
  () =>
    session.value?.pendingResult.value ?? session.value?.results.value[session.value.index.value],
)

const recentPrompts = computed(() => getRecentEntries(10))
const hasPlaceholders = computed(() =>
  Array.from(prompt.value.matchAll(TEMPLATE_PLACEHOLDER_RE), ([, key]) => key!.toLowerCase()).some(
    (key) => key in contentContext,
  ),
)
const resolvedPrompt = computed(() => resolvePlaceholders(prompt.value, contentContext))

const placeholderFields = computed<PlaceholderField[]>(() =>
  [{ name: 'title', label: panel.t('title') }, ...modelFields.value].map(({ name, label }) => ({
    name,
    label,
    preview: getFieldPreview(name),
  })),
)

;(async () => {
  const context = await usePluginContext()
  setConfigTemplates(context.config.promptTemplates ?? [])
  setConfigSkills(context.config.skills ?? [])

  if (!props.request.fields) {
    modelFields.value = await getModelFields()
  }

  // The composer can be gone before its fields have loaded.
  if (composerRequest.value !== props.request) return

  if (props.request.activeField?.path) {
    const fieldDefinition = findFieldDefinition(
      modelFields.value,
      props.request.activeField.path,
    ) as (KirbyFieldProps & { copilot?: { userPrompt?: string } }) | undefined

    if (typeof fieldDefinition?.copilot?.userPrompt === 'string') {
      predefinePrompt(fieldDefinition.copilot.userPrompt)
    }
  }
})()

// A session that ends takes the composer along.
watch(activeSession, (openSession) => {
  if (session.value && openSession !== session.value) closeComposer()
})

onMounted(async () => {
  if (isModal.value) dialogElement.value!.showModal()
  else dialogElement.value!.show()

  window.visualViewport?.addEventListener('resize', followVisualViewport)
  followVisualViewport()

  // A dialog focuses its first button on opening.
  await nextTick()
  editorComponent.value?.focus()
})

onBeforeUnmount(() => {
  window.visualViewport?.removeEventListener('resize', followVisualViewport)

  // A dialog that is removed, not closed, drops the focus it holds, and a
  // modal one keeps the opener inert for as long as it is open.
  const hasFocus = dialogElement.value?.contains(document.activeElement)
  dialogElement.value?.close()
  if (hasFocus && openerElement?.isConnected) {
    ;(openerElement as HTMLElement).focus({ preventScroll: true })
  }
})

function handleEditorSubmit() {
  if (!prompt.value.trim()) return
  submit()
}

function handleEditorKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()

    // Not navigating the history yet.
    if (event.key === 'ArrowUp' && currentIndex.value === -1) {
      lastPrompt.value = prompt.value
    }

    const newPrompt = navigateHistory(event.key === 'ArrowUp' ? 'up' : 'down')

    if (newPrompt !== undefined) {
      prompt.value = newPrompt
      editorComponent.value?.focus()
    }
  }
}

async function submit() {
  if (isRunning.value) return

  if (isFieldGenerationMode.value && selectedFieldNames.value.length === 0) {
    panel.notification.info(panel.t('johannschopplich.copilot.selectFields'))
    return
  }

  const submittedPrompt = prompt.value
  const submittedFiles = [...files.value]

  if (!session.value) {
    session.value = await props.request.onFirstPrompt?.({
      prompt: submittedPrompt,
      files: submittedFiles,
      selectedFieldNames: [...selectedFieldNames.value],
      insertMode: insertOption.value,
    })
    if (!session.value) return
  }

  addToHistory(submittedPrompt)
  prompt.value = ''
  files.value = []
  currentIndex.value = -1
  releasePage()

  const hasResult = await session.value.run(submittedPrompt, { files: submittedFiles })

  if (!hasResult && !prompt.value) prompt.value = submittedPrompt
}

/** Hands the page back: the same dialog in the same place, no longer modal. */
function releasePage() {
  if (!isModal.value) return

  isModal.value = false
  dialogElement.value?.close()
  dialogElement.value?.show()
  editorComponent.value?.focus()
}

function close() {
  session.value?.end()
  closeComposer()
}

function onEscape(event: KeyboardEvent) {
  // A dropdown of the composer closes itself, and a run takes Escape as its abort.
  if ((event.target as HTMLElement).closest('.k-dropdown-content') || isRunning.value) return

  // A drawer would take Escape as its own close request.
  event.preventDefault()
  event.stopPropagation()
  close()
}

function onBackdropClick(event: MouseEvent) {
  if (isModal.value && event.target === dialogElement.value) close()
}

/** Lifts the composer above the on-screen keyboard, which covers what is fixed to the bottom. */
function followVisualViewport() {
  const { visualViewport } = window
  if (!visualViewport || !dialogElement.value) return

  const coveredHeight = window.innerHeight - visualViewport.height - visualViewport.offsetTop
  dialogElement.value.style.setProperty(
    '--copilot-composer-covered',
    `${Math.max(0, coveredHeight)}px`,
  )
}

async function pickFiles() {
  const selectedFiles = await openFilePicker({
    accept: SUPPORTED_FILE_MIME_TYPES.join(','),
  })
  files.value = [...files.value, ...selectedFiles]
}

function pickPages() {
  const cursorOffset = editorComponent.value?.getCursorOffset() ?? prompt.value.length

  panel.dialog.open({
    component: 'k-pages-dialog',
    props: {
      endpoint: 'site/children',
      multiple: true,
      hasSearch: true,
      // The raw API response only has `title`, but `k-item` renders `text`.
      item: (page: Record<string, string>) => ({
        ...page,
        text: page.title,
      }),
    },
    on: {
      submit: (pages: Record<string, string>[]) => {
        let insertIndex = cursorOffset
        for (const page of pages) {
          if (!page.id) continue
          const { nextText, nextIndex } = insertRefToken(
            prompt.value,
            insertIndex,
            `@page://${page.id} `,
          )
          prompt.value = nextText
          insertIndex = nextIndex
        }
        panel.dialog.close()
      },
    },
  })
}

function insertFieldPlaceholder(fieldName: string) {
  const placeholder = `{${fieldName}}`
  editorComponent.value?.insertAtCursor(placeholder)
}

function loadPrompt(promptText: string) {
  prompt.value = promptText
  currentIndex.value = -1
  editorComponent.value?.focus()
}

function getFieldPreview(fieldName: string) {
  const value = contentContext[fieldName] ?? ''
  const stringifiedValue = String(value)

  return stringifiedValue.length > 30 ? `${stringifiedValue.slice(0, 30)}…` : stringifiedValue
}
</script>

<template>
  <dialog
    ref="dialogElement"
    class="k-copilot-composer"
    :aria-label="panel.t('johannschopplich.copilot.label')"
    :data-modal="isModal"
    :data-revising="isRevising"
    @keydown.escape="onEscape"
    @cancel.prevent="close()"
    @click="onBackdropClick"
  >
    <SessionBar
      v-if="session && (hasResults || isRunning)"
      :labels="sessionBarLabels"
      :prompt="sessionBarResult?.isRetry ? sessionBarLabels.retry : sessionBarResult?.prompt"
      :index="session.index.value"
      :count="session.results.value.length"
      :is-running="isRunning"
      @step="session.step(session.index.value + $event)"
      @retry="session.retry()"
      @stop="session.abort()"
      @done="close()"
    />
    <k-button
      v-else
      class="k-copilot-composer-close"
      icon="cancel-small"
      size="xs"
      :title="panel.t('close')"
      @click="close()"
    />

    <ComposerBody
      v-if="!session?.isPromptLocked"
      v-model:selected-field-names="selectedFieldNames"
      v-model:insert-option="insertOption"
      v-model:placeholder-search="placeholderSearch"
      :labels="isRevising ? { ...labels, generate: labels.revise } : labels"
      :prompt="prompt"
      :preview="hasPlaceholders ? resolvedPrompt : undefined"
      :file-previews="filePreviews"
      :fields="isFieldGenerationMode ? modelFields : undefined"
      :selection="session ? undefined : request.selection"
      :insert-options="selectionInsertOptions"
      :placeholder-fields="placeholderFields"
      :templates="templates"
      :all-templates="allTemplates"
      :recent-prompts="recentPrompts"
      @pick-files="pickFiles()"
      @remove-file="files.splice($event, 1)"
      @pick-pages="pickPages()"
      @insert-placeholder="insertFieldPlaceholder($event)"
      @save-template="openSaveTemplateDialog(prompt)"
      @edit-templates="openEditTemplatesDialog()"
      @load-template="loadPrompt($event.prompt)"
      @load-prompt="loadPrompt($event)"
      @submit="submit()"
    >
      <PromptEditor
        ref="editorComponent"
        :value="prompt"
        autofocus
        :placeholder="
          isRevising
            ? labels.followUp
            : panel.t('johannschopplich.copilot.prompt.placeholder') +
              (request.selection
                ? ` (${panel.t('johannschopplich.copilot.prompt.selectionContext')})`
                : '')
        "
        @input="prompt = $event"
        @submit="handleEditorSubmit"
        @keydown="handleEditorKeydown"
      />
    </ComposerBody>

    <LicensingButtonGroup
      v-if="hasLicenseButtons && licenseStatus && licenseDialog"
      :dialog="licenseDialog"
      :license-status="licenseStatus"
      pricing-url="https://kirby.tools/copilot/buy"
      class="k-copilot-composer-licensing-buttons"
    />
  </dialog>
</template>

<style>
:root {
  --copilot-composer-clearance: 14rem;
}

.k-copilot-composer {
  --copilot-composer-line-width: 1px;
  --copilot-composer-line-color: var(--color-border);
  position: fixed;
  inset: auto 0 calc(var(--spacing-6) + var(--copilot-composer-covered, 0px));
  z-index: var(--z-navigation);
  margin: 0 auto;
  padding: 0;
  overflow: visible;
  border: 0;
  width: min(44rem, calc(var(--copilot-composer-available-width, 100vw) - 2 * var(--spacing-3)));
  color: var(--color-text);
  background: var(--input-color-back);
  border-radius: var(--rounded-xl);
  box-shadow: var(--shadow-xl);
  outline: var(--copilot-composer-line-width) solid var(--copilot-composer-line-color);
}

.k-copilot-composer:has(.ProseMirror:focus) {
  --copilot-composer-line-width: 2px;
  --copilot-composer-line-color: var(--color-focus);
}

/* In a drawer, the composer centers on the drawer. */
@supports (anchor-name: --copilot-drawer) {
  .k-drawer[aria-current='true'] {
    anchor-name: --copilot-drawer;
  }

  .k-overlay > .k-copilot-composer {
    --copilot-composer-available-width: anchor-size(width);
    position-anchor: --copilot-drawer;
    right: anchor(right);
    left: anchor(left);
  }
}

.k-copilot-composer::backdrop {
  background: var(--overlay-color-back-dimmed);
}

.k-copilot-composer-close {
  position: absolute;
  top: var(--spacing-1);
  right: var(--spacing-1);
  z-index: 1;
}

/* Keeps the first prompt clear of the close button. */
.k-copilot-composer-close ~ * .k-copilot-prompt-editor {
  padding-right: var(--spacing-6);
}

/* A follow-up is short: one line until the editor types more. */
.k-copilot-composer[data-revising='true'] .k-copilot-prompt-editor,
.k-copilot-composer[data-revising='true'] .k-copilot-prompt-editor .ProseMirror {
  min-height: calc(1.5em + 1rem);
}

/* A tab that is part of the composer, so the line of the composer runs around both. */
.k-copilot-composer-licensing-buttons {
  position: absolute;
  right: var(--spacing-6);
  bottom: 100%;
  padding: var(--spacing-1) var(--spacing-1) 0;
  background: var(--input-color-back);
  border-radius: var(--rounded-lg) var(--rounded-lg) 0 0;
  box-shadow: 0 0 0 var(--copilot-composer-line-width) var(--copilot-composer-line-color);
  /* The line ends where the tab meets the composer. */
  clip-path: inset(
    calc(-1 * var(--copilot-composer-line-width)) calc(-1 * var(--copilot-composer-line-width)) 0
  );
}

/* The colors Kirby gives a themed button that is not filled. */
.k-copilot-composer-licensing-buttons .k-button {
  --button-color-back: transparent;
  --button-color-icon: var(--theme-color-icon);
  --button-color-text: var(--theme-color-text);
}

/* The tab clips what a focus ring draws below a button. */
.k-copilot-composer-licensing-buttons .k-button:focus-visible {
  outline-offset: -2px;
}

/* Room to scroll the last field clear of the composer. */
body:has(> .k-copilot-composer) .k-panel-main,
.k-overlay:has(> .k-copilot-composer) .k-drawer-body {
  padding-bottom: var(--copilot-composer-clearance);
}
</style>
