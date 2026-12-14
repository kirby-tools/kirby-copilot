import type { KirbyFieldProps } from "kirby-types";
import { usePanel } from "kirbyuse";
import {
  EXCLUDED_FIELD_TYPES,
  PLUGIN_MODEL_FIELDS_API_ROUTE,
} from "../constants";

const modelFieldsCache = new Map<string, KirbyFieldProps[]>();

export function useModelFields() {
  const panel = usePanel();

  async function getModelFields() {
    const { path } = panel.view;
    // Kirby disables a field that is not translatable in the content language.
    const cacheKey = `${path}:${panel.language.code}`;

    if (modelFieldsCache.has(cacheKey)) {
      return modelFieldsCache.get(cacheKey)!;
    }

    const fields = await panel.api.get<Record<string, KirbyFieldProps>>(
      PLUGIN_MODEL_FIELDS_API_ROUTE,
      { path },
      undefined,
      // Avoid showing Panel loading indicator.
      true,
    );

    const filteredFields = Object.values(fields).filter(
      (field) => !EXCLUDED_FIELD_TYPES.has(field.type) && !field.hidden,
    );

    modelFieldsCache.set(cacheKey, filteredFields);
    return filteredFields;
  }

  async function getWritableFields() {
    return (await getModelFields()).filter((field) => !field.disabled);
  }

  return {
    getModelFields,
    getWritableFields,
  };
}
