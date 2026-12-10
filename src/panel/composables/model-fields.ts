import type { KirbyFieldProps } from 'kirby-types'
import { useContent, usePanel } from 'kirbyuse'
import { PLUGIN_MODEL_FIELDS_API_ROUTE } from '../constants'
import { EXCLUDED_FIELD_TYPES } from '../schemas/fields'

const modelFieldsCache = new Map<string, KirbyFieldProps[]>()

export function useModelFields() {
  const panel = usePanel()
  const { modelPath } = useContent()

  async function getModelFields() {
    const path = modelPath.value!
    // Kirby disables a field that is not translatable in the content language.
    const cacheKey = `${path}:${panel.language.code}`

    if (modelFieldsCache.has(cacheKey)) {
      return modelFieldsCache.get(cacheKey)!
    }

    const fields = await panel.api.get<Record<string, KirbyFieldProps>>(
      PLUGIN_MODEL_FIELDS_API_ROUTE,
      { path },
      { silent: true },
    )

    const filteredFields = Object.values(fields).filter(
      (field) => field.saveable !== false && !EXCLUDED_FIELD_TYPES.has(field.type) && !field.hidden,
    )

    modelFieldsCache.set(cacheKey, filteredFields)
    return filteredFields
  }

  async function getWritableFields() {
    return (await getModelFields()).filter((field) => !field.disabled)
  }

  return {
    getModelFields,
    getWritableFields,
  }
}
