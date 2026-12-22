import type {
  KirbyBlock,
  KirbyBlocksFieldProps,
  KirbyEntriesFieldProps,
  KirbyFieldProps,
  KirbyLayout,
  KirbyLayoutFieldProps,
  KirbyObjectFieldProps,
  KirbyStructureFieldProps,
} from "kirby-types";
import type { SchemaContext } from "../schemas/types";
import type { KirbyFieldset } from "../types";
import { isObject, toArray } from "utilful";
import { PLUGIN_FIELDSETS_API_ROUTE } from "../constants";
import { loadAISDK } from "../utils/ai";
import {
  isOptionsField,
  isWithinEnumLimit,
  resolveOptionValues,
  takesNewValues,
} from "../utils/fields";
import { usePluginContext } from "./plugin";

const APPENDED_FIELD_TYPES = new Set([
  "blocks",
  "layout",
  "structure",
  "entries",
]);

let fieldsets: KirbyFieldset[] | undefined;
let pendingPromise: Promise<KirbyFieldset[]> | undefined;

function getFieldsets() {
  if (fieldsets) return Promise.resolve(fieldsets);
  if (pendingPromise) return pendingPromise;

  pendingPromise = window.panel.api
    .get<KirbyFieldset[]>(
      PLUGIN_FIELDSETS_API_ROUTE,
      undefined,
      undefined,
      // Avoid showing Panel loading indicator.
      true,
    )
    .then((response) => {
      fieldsets = response;
      return fieldsets;
    })
    // Without this a failing request stays cached as a rejection and no later view recovers without a full reload.
    .finally(() => {
      pendingPromise = undefined;
    });

  return pendingPromise;
}

/** Lets a blocks field nested in another field generate its block types. */
export async function getBlockSchemaContext(): Promise<SchemaContext> {
  const { generateBlockSchema } = await loadAISDK();
  return {
    fieldsets: await resolveFieldsets(),
    generateBlockSchema: (fieldset) => generateBlockSchema(fieldset),
  };
}

async function resolveFieldsets(
  fieldConfig?: KirbyBlocksFieldProps | KirbyLayoutFieldProps,
) {
  let currentFieldsets = await getFieldsets();
  const { config } = await usePluginContext();

  const { excludedBlocks } = config;
  if (Array.isArray(excludedBlocks)) {
    currentFieldsets = currentFieldsets.filter(
      (fieldset) => !excludedBlocks.includes(fieldset.type),
    );
  }

  if (fieldConfig?.fieldsets) {
    const fieldsetTypes = Array.isArray(fieldConfig.fieldsets)
      ? fieldConfig.fieldsets
      : Object.keys(fieldConfig.fieldsets).filter(
          // Kirby disables a block type that is not translatable in the content language.
          (type) => !fieldConfig.fieldsets[type]?.disabled,
        );

    currentFieldsets = currentFieldsets.filter((fieldset) =>
      fieldsetTypes.includes(fieldset.type),
    );
  }

  return currentFieldsets;
}

export function useBlocks() {
  async function getZodSchema(fieldConfig: KirbyBlocksFieldProps) {
    const { generateKirbyBlocksSchema } = await loadAISDK();
    return generateKirbyBlocksSchema(
      await resolveFieldsets(fieldConfig),
      fieldConfig,
      await resolveFieldsets(),
    );
  }

  return {
    getZodSchema,
  };
}

export function useLayouts() {
  async function getZodSchema(fieldConfig: KirbyLayoutFieldProps) {
    const { generateKirbyLayoutsSchema } = await loadAISDK();
    return generateKirbyLayoutsSchema(
      await resolveFieldsets(fieldConfig),
      fieldConfig,
      await resolveFieldsets(),
    );
  }

  return {
    getZodSchema,
  };
}

export function processFieldValues({
  object,
  selectedFields,
  currentContent,
  normalizeValue,
}: {
  object: Record<string, unknown>;
  selectedFields: KirbyFieldProps[];
  currentContent: Record<string, unknown>;
  normalizeValue: Awaited<ReturnType<typeof createValueNormalizer>>;
}) {
  const processedContent: Record<string, unknown> = {};

  for (const field of selectedFields) {
    const fieldValue = object[field.name];
    if (isEmptyValue(fieldValue)) continue;

    const currentFieldContent = currentContent[field.name];

    if (APPENDED_FIELD_TYPES.has(field.type)) {
      if (Array.isArray(fieldValue)) {
        processedContent[field.name] = [
          ...toArray(currentFieldContent),
          ...normalizeValue(field, fieldValue),
        ];
      }
    } else if (field.type === "object") {
      const filledSubValues = Object.fromEntries(
        Object.entries(toRecord(normalizeValue(field, fieldValue))).filter(
          ([, subValue]) => !isEmptyValue(subValue),
        ),
      );

      processedContent[field.name] =
        Object.keys(filledSubValues).length > 0
          ? { ...toRecord(currentFieldContent), ...filledSubValues }
          : currentFieldContent;
    } else {
      // An answer outside the field's options comes back empty, and an earlier
      // partial may have been one of them.
      const value = normalizeValue(field, fieldValue);
      processedContent[field.name] = isEmptyValue(value)
        ? currentFieldContent
        : value;
    }
  }

  return processedContent;
}

/**
 * Creates the normalizer of a run, which gives every generated block and
 * layout of a field value the ID Kirby tells them apart by. Each streamed
 * partial repeats the items of the one before, and a new ID per partial makes
 * Kirby mount every block anew.
 */
export async function createValueNormalizer() {
  // The block schemas are built from these fieldsets, so their fields lead to
  // the blocks a generated block holds.
  const availableFieldsets = await getFieldsets();
  const ids = new Map<string, string>();

  function stableId(path: string) {
    let id = ids.get(path);
    if (!id) ids.set(path, (id = crypto.randomUUID()));
    return id;
  }

  function normalizeBlock(block: Partial<KirbyBlock>, path: string) {
    block.isHidden ??= false;
    block.id ??= stableId(path);

    const fields = availableFieldsets.find(
      (fieldset) => fieldset.type === block.type,
    )?.fields;
    if (fields && block.content) normalizeFields(fields, block.content, path);

    return block as KirbyBlock;
  }

  function normalizeLayout(layout: Partial<KirbyLayout>, path: string) {
    layout.id ??= stableId(path);
    layout.attrs ??= [];
    layout.columns = (layout.columns ?? []).map((column, columnIndex) => {
      const columnPath = `${path}/${columnIndex}`;
      column.id ??= stableId(columnPath);
      column.width ??= "1/1";
      column.blocks = (column.blocks ?? []).map((block, blockIndex) =>
        normalizeBlock(block, `${columnPath}/${blockIndex}`),
      );
      return column;
    });
  }

  function normalizeFields(
    fields: Record<string, KirbyFieldProps>,
    content: Record<string, unknown>,
    path: string,
  ) {
    for (const [name, field] of Object.entries(fields)) {
      if (name in content) {
        content[name] = normalizeValue(field, content[name], `${path}/${name}`);
      }
    }
  }

  function normalizeValue<T>(
    field: KirbyFieldProps,
    value: T,
    path = field.name,
  ): T {
    if (value == null) return value;

    if (field.type === "blocks" || field.type === "layout") {
      for (const [index, item] of (value as unknown[]).entries()) {
        if (field.type === "layout") {
          normalizeLayout(item as Partial<KirbyLayout>, `${path}/${index}`);
        } else {
          normalizeBlock(item as Partial<KirbyBlock>, `${path}/${index}`);
        }
      }

      return value;
    }

    const { fields } = field as
      KirbyStructureFieldProps | KirbyObjectFieldProps;
    if (!fields) return dropUnknownOptions(field, value);

    if (field.type === "structure") {
      for (const [index, row] of (
        value as Record<string, unknown>[]
      ).entries()) {
        normalizeFields(fields, row, `${path}/${index}`);
      }
    } else if (field.type === "object") {
      normalizeFields(fields, value as Record<string, unknown>, path);
    }

    return value;
  }

  return normalizeValue;
}

/**
 * A field past `MAX_ENUM_OPTIONS` options names them in its schema's
 * description only, so nothing holds the model to them.
 */
function dropUnknownOptions<T>(field: KirbyFieldProps, value: T): T {
  const optionsField =
    field.type === "entries" ? (field as KirbyEntriesFieldProps).field : field;

  if (
    !isOptionsField(optionsField) ||
    takesNewValues(optionsField) ||
    isWithinEnumLimit(optionsField)
  ) {
    return value;
  }

  const optionValues = new Set(resolveOptionValues(optionsField));

  return (
    Array.isArray(value)
      ? value.filter((item) => optionValues.has(String(item)))
      : optionValues.has(String(value))
        ? value
        : ""
  ) as T;
}

function isEmptyValue(value: unknown) {
  return (
    value == null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** An object field without content holds an empty string. */
function toRecord(value: unknown): Record<string, unknown> {
  return isObject(value) ? value : {};
}
