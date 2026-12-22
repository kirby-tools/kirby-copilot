<script setup lang="ts">
import type { PropType } from 'vue'
import type { Session } from '../composables'
import type { LogLevel } from '../constants'
import type { ButtonOptionsResponse } from '../types'
import { useContent, usePanel } from 'kirbyuse'
import { computed, ref, shallowRef } from 'vue'
import {
  ensurePlaygroundApiKey,
  openComposer,
  startSession,
  useModelFields,
  usePluginContext,
} from '../composables'
import { PLUGIN_BUTTON_OPTIONS_API_ROUTE } from '../constants'
import { createFieldsSink } from '../extensions/fields-sink'
import { createViewContent, isGeneratedField, loadAIModule } from '../utils'
import ViewButtonBody from './Ui/ViewButtonBody.vue'

// The view button props Kirby passes (`disabled`, `responsive`, …) would override the button's own.
defineOptions({ inheritAttrs: false })

const props = defineProps({
  label: String,
  userPrompt: String,
  systemPrompt: String,
  logLevel: String as PropType<LogLevel>,
  // Vue reads a Boolean prop that is not set as `false`.
  viewContent: { type: Boolean, default: undefined },
  icon: String,
  theme: String,
})

const panel = usePanel()
const {
  currentContent,
  isEditable: isContentEditable,
  modelPath,
  update: updateContent,
} = useContent()
const { getModelFields } = useModelFields()

const session = shallowRef<Session>()
const isGenerating = computed(() => session.value?.isRunning.value ?? false)

function isNonEmptyString(value: unknown) {
  return typeof value === 'string' && value !== ''
}

async function openFieldsComposer() {
  if (isGenerating.value) return

  if (!ensurePlaygroundApiKey()) return

  const viewPath = panel.view.path
  const languageCode = panel.language.code
  const [modelFields, { config }, queriedProps] = await Promise.all([
    getModelFields(),
    usePluginContext(),
    // A view button's props reach the Panel unresolved, so the server resolves the prompts.
    isNonEmptyString(props.userPrompt) || isNonEmptyString(props.systemPrompt)
      ? panel.api.get<ButtonOptionsResponse>(
          PLUGIN_BUTTON_OPTIONS_API_ROUTE,
          { path: modelPath.value },
          { silent: true },
        )
      : props,
  ])

  const fields = modelFields.filter(isGeneratedField)

  if (fields.length === 0) {
    panel.notification.info(panel.t('johannschopplich.copilot.fields.empty'))
    return
  }

  // The route answers `null` for a prop the blueprint doesn't set, like one
  // from `panel.viewButtons`, which the button then uses as written.
  const userPrompt = queriedProps.userPrompt ?? props.userPrompt
  const systemPrompt = queriedProps.systemPrompt ?? props.systemPrompt

  if (panel.view.path !== viewPath || panel.language.code !== languageCode) return

  const selectedFieldNames = ref<string[]>([])
  const shouldSendViewContent = props.viewContent ?? config.viewContent

  openComposer({
    fieldSelection: { fields, names: selectedFieldNames },
    userPrompt,
    onFirstPrompt() {
      const sink = createFieldsSink({
        fields,
        selectedFieldNames,
        content: currentContent,
        update: updateContent,
      })
      const startedSession = startSession({
        streamOptions: {
          systemPrompt: systemPrompt ?? undefined,
          logLevel: props.logLevel,
        },
        async prepareRun() {
          const schema = await sink.joinSelectedFields()

          if (!schema) {
            panel.notification.info(panel.t('johannschopplich.copilot.selectFields'))
            return false
          }

          const { Output, toReferencedJsonSchema } = await loadAIModule()

          return {
            output: Output.object({ schema: toReferencedJsonSchema(schema) }),
            viewContent: shouldSendViewContent
              ? createViewContent(modelFields, currentContent.value)
              : undefined,
          }
        },
        sink,
      })
      session.value = startedSession
      return startedSession
    },
  })
}
</script>

<template>
  <ViewButtonBody
    :label="label || panel.t('johannschopplich.copilot.label')"
    :icon="icon"
    :theme="theme"
    :is-generating="isGenerating"
    :disabled="!isGenerating && !isContentEditable"
    @click="openFieldsComposer()"
    @abort="session?.abort()"
  />
</template>
