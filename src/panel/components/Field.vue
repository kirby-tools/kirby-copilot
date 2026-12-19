<script setup lang="ts">
import type { KirbyBlocksFieldProps, KirbyFieldProps, KirbyLayoutFieldProps } from 'kirby-types'
import type { PropType } from 'vue'
import type { Session, SessionOptions } from '../composables'
import type { LogLevel } from '../constants'
import type { CopilotFieldError, InsertMode, PluginConfig } from '../types'
import { licenseProps } from '@kirby-tools/licensing'
import { LicensingButtonGroup } from '@kirby-tools/licensing/components'
import { useContent, usePanel } from 'kirbyuse'
import {
  disabled as disabledProp,
  help as helpProp,
  id as idProp,
  name as nameProp,
} from 'kirbyuse/props'
import { computed, ref, shallowRef, watch } from 'vue'
import {
  activeSession,
  createValueNormalizer,
  endActiveSession,
  ensurePlaygroundApiKey,
  getItemSchema,
  openComposer,
  startSession,
  useFilePreviews,
  usePluginContext,
} from '../composables'
import { SUPPORTED_FILE_MIME_TYPES, SUPPORTED_IMAGE_MIME_TYPES } from '../constants'
import { getHashedStorageKey, getResponseFormat, loadAIModule, openFilePicker } from '../utils'
import { createFieldLabels } from '../utils/labels'
import FieldBody from './Ui/FieldBody.vue'

const props = defineProps({
  ...disabledProp,
  ...helpProp,
  ...idProp,
  ...nameProp,
  label: {
    type: String,
    required: true,
  },
  field: [Object, String] as PropType<KirbyFieldProps | string>,
  userPrompt: String,
  systemPrompt: String,
  storage: {
    type: Boolean,
    default: true,
  },
  editable: {
    type: Boolean,
    default: true,
  },
  files: {
    type: [Boolean, String] as PropType<boolean | 'auto'>,
    default: true,
  },
  insertMode: {
    type: String as PropType<InsertMode>,
    default: 'append',
  },
  icon: String,
  theme: String,
  logLevel: String as PropType<LogLevel>,
  modelFile: Object as PropType<{ mime: string; url: string }>,
  ...licenseProps,
})

// Declared so the form's `@input` listener doesn't fall through to the root,
// where the prompt's native `input` events would become the field's value.
defineEmits<{ (event: 'input', value: unknown): void }>()

const panel = usePanel()
const {
  currentContent,
  isEditable: isContentEditable,
  modelPath,
  update: updateContent,
} = useContent()

const hasLicenseButtons = !__PLAYGROUND__
const targetField = computed(() => (typeof props.field === 'object' ? props.field : undefined))
// Without a textarea, a stored prompt would run hidden from the editor.
const isStorageEnabled = computed(
  () => props.storage && props.editable && targetField.value !== undefined,
)
const storageKey = computed(() =>
  targetField.value
    ? getHashedStorageKey(modelPath.value, targetField.value.name.toLowerCase())
    : undefined,
)

const config = ref<PluginConfig>()
const session = shallowRef<Session>()
const isSessionOpen = computed(
  () => session.value !== undefined && activeSession.value === session.value,
)
const isGenerating = computed(() => isSessionOpen.value && session.value!.isRunning.value)
// Storage only decides whether a previous session overrides the defaults.
const currentPrompt = ref(
  (isStorageEnabled.value && localStorage.getItem(`${storageKey.value}$prompt`)) ||
    props.userPrompt ||
    '',
)
const files = ref<File[]>([])
const filePreviews = useFilePreviews(files)

const canUndo = computed(
  () => isSessionOpen.value && !isGenerating.value && session.value!.index.value >= 0,
)

const labels = createFieldLabels(panel.t)
const setupError = computed<CopilotFieldError | undefined>(() => {
  if (!config.value) return

  if (!config.value.providers?.[config.value.provider]?.model) {
    return { type: 'model', provider: config.value.provider }
  }

  if (!targetField.value || !(targetField.value.name.toLowerCase() in currentContent.value)) {
    return {
      type: 'field',
      field: targetField.value?.name ?? String(props.field),
    }
  }

  if (!props.editable && !props.userPrompt) {
    return { type: 'userPrompt' }
  }

  return undefined
})
const modelFileText = computed(() => {
  if (!props.modelFile) return

  return panel.t(
    `johannschopplich.copilot.context.file.${
      SUPPORTED_IMAGE_MIME_TYPES.includes(props.modelFile.mime) ? 'model' : 'unsupported'
    }`,
  )
})

watch(currentPrompt, (value) => {
  if (!isStorageEnabled.value) return

  if (value && value !== props.userPrompt) {
    localStorage.setItem(`${storageKey.value}$prompt`, value)
  } else {
    localStorage.removeItem(`${storageKey.value}$prompt`)
  }
})

;(async () => {
  try {
    config.value = (await usePluginContext()).config
  } catch (error) {
    panel.error(error as Error)
  }
})()

async function generate() {
  if (isGenerating.value) return
  if (!ensurePlaygroundApiKey()) return

  if (!currentPrompt.value) {
    panel.notification.info(panel.t('johannschopplich.copilot.prompt.empty'))
    return
  }

  const field = targetField.value
  if (!field) return

  // Generating again starts over from what the field held before.
  if (isSessionOpen.value) await session.value!.discard()
  if (!endActiveSession()) return

  const startedSession = startSession(createSessionOptions(field))
  session.value = startedSession

  let runFiles: File[]

  try {
    runFiles = [...files.value, ...(await loadModelFiles())]
  } catch (error) {
    startedSession.end()
    panel.error(error as Error)
    return
  }

  // Another view, content language or session took over while the image loaded.
  if (activeSession.value !== startedSession) return

  // The composer opens with the run, so it never offers a session that is about to start one.
  openComposer({ session: startedSession, sinkFieldName: field.name.toLowerCase() })

  const hasResult = await startedSession.run(currentPrompt.value, { files: runFiles })
  // Without a result there is nothing to revise.
  if (!hasResult) startedSession.end()
}

/**
 * Loads the image a file view attaches with `files: auto`. It is only ever
 * sent, never shown, so it waits for the run that needs it.
 */
async function loadModelFiles(): Promise<File[]> {
  if (!props.modelFile || !SUPPORTED_IMAGE_MIME_TYPES.includes(props.modelFile.mime)) return []

  const { mime, url } = props.modelFile
  const response = await fetch(url)
  const filename = url.split('/').pop() || 'file'

  if (!response.ok) {
    throw new Error(`Failed to load ${filename} (${response.status})`)
  }

  return [new File([await response.blob()], filename, { type: mime })]
}

function createSessionOptions(field: KirbyFieldProps): SessionOptions {
  const fieldName = field.name.toLowerCase()
  const fieldType = field.type
  const isStructured = fieldType === 'layout' || fieldType === 'blocks'
  const baseContent = currentContent.value[fieldName]
  const keptContent = props.insertMode === 'replace' ? undefined : baseContent
  // Text that ends on a tag, like a writer's paragraph or a list, takes no space.
  const separator = !isStructured && /[^\s>]$/.test(String(keptContent ?? '')) ? ' ' : ''
  const normalizeValue = createValueNormalizer()
  let isRendering = false

  return {
    isPromptLocked: !props.editable,
    streamOptions: {
      systemPrompt: props.systemPrompt,
      responseFormat: isStructured ? undefined : getResponseFormat(fieldType),
      logLevel: props.logLevel,
    },
    prepareRun: isStructured
      ? async () => {
          const schema = await getItemSchema(field as KirbyBlocksFieldProps | KirbyLayoutFieldProps)
          const { Output, toReferencedJsonSchema } = await loadAIModule()

          return {
            output: Output.array({
              element: toReferencedJsonSchema(schema),
            }),
          }
        }
      : undefined,
    sink: {
      async render(result, { isFinal }) {
        const fieldContent =
          result === undefined
            ? baseContent
            : isStructured
              ? [
                  ...((keptContent ?? []) as unknown[]),
                  ...normalizeValue(field, Array.isArray(result) ? result : []),
                ]
              : (keptContent ?? '') + separator + String(result)

        isRendering = true

        try {
          // Only a final result is saved.
          return await updateContent({ [fieldName]: fieldContent }, isFinal)
        } finally {
          isRendering = false
        }
      },
      watchManualEdits: (end) =>
        watch(
          () => JSON.stringify(currentContent.value[fieldName]),
          () => {
            if (!isRendering) end()
          },
          { flush: 'sync' },
        ),
    },
  }
}

function abort() {
  session.value?.abort()
}

function undo() {
  session.value?.discard()
}

async function pickFiles() {
  const selectedFiles = await openFilePicker({
    accept: SUPPORTED_FILE_MIME_TYPES.join(','),
  })
  files.value = [...files.value, ...selectedFiles]
}
</script>

<template>
  <FieldBody
    :id="id"
    v-model:prompt="currentPrompt"
    :disabled="disabled || !isContentEditable"
    :help="help"
    :label="label"
    :name="name"
    :labels="labels"
    :is-loading="!config"
    :error="setupError"
    :icon="icon"
    :theme="theme ?? undefined"
    :editable="editable"
    :files="$props.files"
    :user-prompt="userPrompt"
    :is-generating="isGenerating"
    :can-undo="canUndo"
    :file-previews="filePreviews"
    :model-file-text="modelFileText"
    @generate="generate()"
    @abort="abort()"
    @undo="undo()"
    @pick-files="pickFiles()"
    @remove-file="files.splice($event, 1)"
  >
    <template v-if="hasLicenseButtons" #options>
      <LicensingButtonGroup
        :dialog="licenseDialog"
        :license-status="licenseStatus"
        pricing-url="https://kirby.tools/copilot/buy"
        variant="filled"
      />
    </template>
  </FieldBody>
</template>
