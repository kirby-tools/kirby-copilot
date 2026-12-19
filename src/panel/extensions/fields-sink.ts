import type { KirbyBlocksFieldProps, KirbyFieldProps, KirbyLayoutFieldProps } from 'kirby-types'
import type { Ref } from 'vue'
import type { z } from 'zod'
import type { SessionSink } from '../composables'
import type { SchemaContext } from '../schemas/types'
import { isObject, toArray } from 'utilful'
import { shallowReactive, watch } from 'vue'
import {
  createConfiguredSchemaContext,
  createValueNormalizer,
  getItemSchema,
} from '../composables/kirby-content'
import { loadAIModule } from '../utils/ai'

const APPENDED_FIELD_TYPES = new Set(['blocks', 'layout', 'structure', 'entries'])

/** Field values of a result, each with the count of its field's joins when the run wrote it. */
type FieldsResult = Record<string, { value: unknown; joinCount: number }>

export interface FieldsSink extends SessionSink {
  /** Resolves with the schema of the fields the next run writes, or `undefined` when it would write none. */
  joinSelectedFields: () => Promise<z.ZodObject | undefined>
}

export function createFieldsSink({
  fields,
  selectedFieldNames,
  content,
  update,
}: {
  fields: KirbyFieldProps[]
  /** Field selection, which a field that leaves the session drops out of. */
  selectedFieldNames: Ref<string[]>
  content: Readonly<Ref<Record<string, unknown>>>
  /** Writes field values to the view; `false` reports a refused save. */
  update: (values: Record<string, unknown>, shouldSave: boolean) => Promise<boolean | void>
}): FieldsSink {
  const normalizeValue = createValueNormalizer()
  const objectFieldNames = new Set(
    fields.filter((field) => field.type === 'object').map((field) => field.name),
  )
  const schemas: Record<string, z.ZodType | undefined> = {}
  /** Shared by all fields of the session, so a block type two fields allow gets one schema. */
  let schemaContext: SchemaContext | undefined
  /** Per field of the session: what it held when it joined. */
  const baseContent = shallowReactive<Record<string, unknown>>({})
  /** Per field of the session: the value the session last saw, serialized. */
  const seenContent: Record<string, string> = {}
  /** Joins per field, so that a result from before a change by hand no longer reaches it. */
  const joinCounts: Record<string, number> = {}
  let runFieldNames: string[] = []
  let isRendering = false

  function leave(fieldName: string) {
    delete baseContent[fieldName]
    delete seenContent[fieldName]
    selectedFieldNames.value = selectedFieldNames.value.filter((name) => name !== fieldName)
  }

  return {
    async joinSelectedFields() {
      const { fieldToZodSchema, z } = await loadAIModule()
      schemaContext ??= await createConfiguredSchemaContext()

      for (const field of fields) {
        if (!selectedFieldNames.value.includes(field.name) || field.name in baseContent) continue

        schemas[field.name] ??=
          field.type === 'layout' || field.type === 'blocks'
            ? z.array(
                await getItemSchema(
                  field as KirbyBlocksFieldProps | KirbyLayoutFieldProps,
                  schemaContext,
                ),
              )
            : fieldToZodSchema(field, schemaContext)
        if (!schemas[field.name]) continue

        const fieldContent = content.value[field.name]
        seenContent[field.name] = JSON.stringify(fieldContent)
        joinCounts[field.name] = (joinCounts[field.name] ?? 0) + 1
        // Last: joining wakes the watcher for changes by hand.
        baseContent[field.name] = fieldContent
      }

      runFieldNames = selectedFieldNames.value.filter((name) => name in baseContent)
      if (runFieldNames.length === 0) return

      return z.object(Object.fromEntries(runFieldNames.map((name) => [name, schemas[name]!])))
    },
    merge(revisedResult, output) {
      const result = { ...(revisedResult as FieldsResult | undefined) }

      for (const name of runFieldNames) {
        let fieldValue = (output as Record<string, unknown> | undefined)?.[name]
        if (isEmptyValue(fieldValue)) continue

        if (objectFieldNames.has(name)) {
          const filledSubValues = toFilledRecord(fieldValue)
          if (Object.keys(filledSubValues).length === 0) continue

          const revisedField = result[name]
          fieldValue = {
            ...(revisedField?.joinCount === joinCounts[name] ? toRecord(revisedField!.value) : {}),
            ...filledSubValues,
          }
        }

        result[name] = { value: fieldValue, joinCount: joinCounts[name]! }
      }

      return result
    },
    async render(result, { isFinal }) {
      const fieldsContent: Record<string, unknown> = {}

      for (const field of fields) {
        if (!(field.name in baseContent)) continue

        const fieldResult = (result as FieldsResult | undefined)?.[field.name]
        const fieldBase = baseContent[field.name]

        if (fieldResult?.joinCount !== joinCounts[field.name]) {
          fieldsContent[field.name] = fieldBase
          continue
        }

        // A field that joins again holds the blocks of its earlier join. An
        // option outside a field's options, which the normalizer empties,
        // leaves the field or sub-field as it was.
        const normalizedValue = normalizeValue(
          field,
          fieldResult!.value,
          `${field.name}#${joinCounts[field.name]}`,
        )

        if (APPENDED_FIELD_TYPES.has(field.type)) {
          fieldsContent[field.name] = [...toArray(fieldBase), ...toArray(normalizedValue)]
        } else if (field.type === 'object') {
          fieldsContent[field.name] = { ...toRecord(fieldBase), ...toFilledRecord(normalizedValue) }
        } else {
          fieldsContent[field.name] = isEmptyValue(normalizedValue) ? fieldBase : normalizedValue
        }
      }

      isRendering = true

      try {
        return await update(fieldsContent, isFinal)
      } finally {
        isRendering = false
      }
    },
    watchManualEdits: (end) =>
      watch(
        () => Object.keys(baseContent).map((name) => JSON.stringify(content.value[name])),
        () => {
          for (const name of Object.keys(baseContent)) {
            const fieldContent = JSON.stringify(content.value[name])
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
  }
}

function isEmptyValue(value: unknown) {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0)
}

/** An object field without content holds an empty array. */
function toRecord(value: unknown): Record<string, unknown> {
  return isObject(value) ? value : {}
}

function toFilledRecord(value: unknown) {
  return Object.fromEntries(
    Object.entries(toRecord(value)).filter(([, subValue]) => !isEmptyValue(subValue)),
  )
}
