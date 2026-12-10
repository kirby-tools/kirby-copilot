<script setup lang="ts">
import type { KirbyBlocksFieldProps, KirbyFieldProps, KirbyLayoutFieldProps } from 'kirby-types'
import type { PropType, Ref } from 'vue'
import type { Session, SessionOptions } from '../composables'
import type { LogLevel } from '../constants'
import type { ButtonOptionsResponse } from '../types'
import { useContent, usePanel } from 'kirbyuse'
import { computed, ref, shallowReactive, shallowRef, watch } from 'vue'
import { z } from 'zod'
import {
  createItemNormalizer,
  ensurePlaygroundApiKey,
  openComposer,
  startSession,
  useBlocks,
  useLayouts,
  useModelFields,
} from '../composables'
import { PLUGIN_BUTTON_OPTIONS_API_ROUTE } from '../constants'
import { fieldToZodSchema } from '../schemas/fields'
import { loadAISDK } from '../utils'
import ViewButtonBody from './Ui/ViewButtonBody.vue'

/** Field values of a result, each with the count of its field's joins when the run wrote it. */
type FieldsResult = Record<string, { value: unknown; joinCount: number }>

// The view button props Kirby passes (`disabled`, `responsive`, …) would override the button's own.
defineOptions({ inheritAttrs: false })

const props = defineProps({
  label: String,
  userPrompt: String,
  systemPrompt: String,
  logLevel: String as PropType<LogLevel>,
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
  const fields = await getModelFields()

  if (fields.length === 0) {
    panel.notification.info(panel.t('johannschopplich.copilot.fields.empty'))
    return
  }

  // A view button's props reach the Panel unresolved, so the server resolves
  // a prompt given as a non-empty string.
  const queriedProps: ButtonOptionsResponse =
    isNonEmptyString(props.userPrompt) || isNonEmptyString(props.systemPrompt)
      ? await panel.api.get<ButtonOptionsResponse>(
          PLUGIN_BUTTON_OPTIONS_API_ROUTE,
          { path: modelPath.value },
          { silent: true },
        )
      : props
  // The route answers `null` for a prop the blueprint doesn't set, like one
  // from `panel.viewButtons`, which the button then uses as written.
  const userPrompt = queriedProps.userPrompt ?? props.userPrompt
  const systemPrompt = queriedProps.systemPrompt ?? props.systemPrompt

  if (panel.view.path !== viewPath || panel.language.code !== languageCode) return

  const selectedFieldNames = ref<string[]>([])

  openComposer({
    fieldSelection: { fields, names: selectedFieldNames },
    userPrompt,
    onFirstPrompt() {
      const startedSession = startSession(
        createSessionOptions(fields, {
          selectedFieldNames,
          systemPrompt: systemPrompt ?? undefined,
        }),
      )
      session.value = startedSession
      return startedSession
    },
  })
}

/**
 * Builds the session over the view's fields. A field joins with the first run
 * it is selected for and leaves once the editor changes it by hand.
 */
function createSessionOptions(
  fields: KirbyFieldProps[],
  {
    selectedFieldNames,
    systemPrompt,
  }: { selectedFieldNames: Ref<string[]>; systemPrompt?: string },
): SessionOptions {
  const normalizeItems = createItemNormalizer()
  const schemas: Record<string, z.ZodType | undefined> = {}
  /** Per field of the session: what it held when it joined. */
  const baseContent = shallowReactive<Record<string, unknown>>({})
  /** Per field of the session: the value the session last saw, serialized. */
  const seenContent: Record<string, string> = {}
  /** Joins per field, so that a result from before a change by hand no longer reaches it. */
  const joinCounts: Record<string, number> = {}
  let runFieldNames: string[] = []
  let isRendering = false

  async function joinSelectedFields() {
    for (const field of fields) {
      if (!selectedFieldNames.value.includes(field.name) || field.name in baseContent) continue

      schemas[field.name] ??=
        field.type === 'layout'
          ? z.array(await useLayouts().getZodSchema(field as KirbyLayoutFieldProps))
          : field.type === 'blocks'
            ? z.array(await useBlocks().getZodSchema(field as KirbyBlocksFieldProps))
            : fieldToZodSchema(field)
      if (!schemas[field.name]) continue

      const fieldContent = currentContent.value[field.name]
      seenContent[field.name] = JSON.stringify(fieldContent)
      joinCounts[field.name] = (joinCounts[field.name] ?? 0) + 1
      // Last: joining wakes the watcher for changes by hand.
      baseContent[field.name] = fieldContent
    }
  }

  function leave(fieldName: string) {
    delete baseContent[fieldName]
    delete seenContent[fieldName]
    selectedFieldNames.value = selectedFieldNames.value.filter((name) => name !== fieldName)
  }

  return {
    streamOptions: { systemPrompt, logLevel: props.logLevel },
    async prepareRun() {
      await joinSelectedFields()
      runFieldNames = selectedFieldNames.value.filter((name) => name in baseContent)

      if (runFieldNames.length === 0) {
        panel.notification.info(panel.t('johannschopplich.copilot.selectFields'))
        return false
      }

      const { Output } = await loadAISDK()

      return {
        output: Output.object({
          schema: z.object(Object.fromEntries(runFieldNames.map((name) => [name, schemas[name]!]))),
        }),
      }
    },
    sink: {
      // An empty value keeps a field as it is.
      merge(revisedResult, output) {
        const result = { ...(revisedResult as FieldsResult | undefined) }

        for (const name of runFieldNames) {
          const value = (output as Record<string, unknown> | undefined)?.[name]
          if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) {
            continue
          }

          result[name] = { value, joinCount: joinCounts[name]! }
        }

        return result
      },
      async render(result, { isFinal }) {
        const fieldsContent: Record<string, unknown> = {}

        for (const field of fields) {
          if (!(field.name in baseContent)) continue

          const fieldResult = (result as FieldsResult | undefined)?.[field.name]
          const fieldBase = baseContent[field.name]

          fieldsContent[field.name] =
            fieldResult?.joinCount !== joinCounts[field.name]
              ? fieldBase
              : field.type === 'layout' || field.type === 'blocks'
                ? [
                    ...(fieldBase as unknown[]),
                    ...normalizeItems(field.type, fieldResult!.value as unknown[], field.name),
                  ]
                : fieldResult!.value
        }

        isRendering = true

        try {
          // Only a final result is saved.
          return await updateContent(fieldsContent, isFinal)
        } finally {
          isRendering = false
        }
      },
      watchManualEdits: (end) =>
        watch(
          () => Object.keys(baseContent).map((name) => JSON.stringify(currentContent.value[name])),
          () => {
            for (const name of Object.keys(baseContent)) {
              const fieldContent = JSON.stringify(currentContent.value[name])
              if (fieldContent === seenContent[name]) continue

              if (isRendering) seenContent[name] = fieldContent
              else leave(name)
            }

            // A field selected for the next run keeps the session open.
            if (Object.keys(baseContent).length === 0 && selectedFieldNames.value.length === 0) {
              end()
            }
          },
          { flush: 'sync' },
        ),
    },
  }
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
