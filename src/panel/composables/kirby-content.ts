import type {
  KirbyBlock,
  KirbyBlocksFieldProps,
  KirbyLayout,
  KirbyLayoutFieldProps,
} from "kirby-types";
import type { KirbyFieldset } from "../types";
import { PLUGIN_FIELDSETS_API_ROUTE } from "../constants";
import { loadAISDK } from "../utils/ai";
import { usePluginContext } from "./plugin";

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

export function useBlocks() {
  async function getZodSchema(fieldConfig: KirbyBlocksFieldProps) {
    let currentFieldsets = await getFieldsets();
    const { config } = await usePluginContext();

    const { excludedBlocks } = config;
    if (Array.isArray(excludedBlocks)) {
      currentFieldsets = currentFieldsets.filter(
        (fieldset) => !excludedBlocks.includes(fieldset.type),
      );
    }

    if (fieldConfig.fieldsets) {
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

    const { generateKirbyBlocksSchema } = await loadAISDK();
    return generateKirbyBlocksSchema(currentFieldsets);
  }

  return {
    getZodSchema,
    normalizeBlock,
  };
}

export function useLayouts() {
  async function getZodSchema(fieldConfig: KirbyLayoutFieldProps) {
    let currentFieldsets = await getFieldsets();
    const { config } = await usePluginContext();

    const { excludedBlocks } = config;
    if (Array.isArray(excludedBlocks)) {
      currentFieldsets = currentFieldsets.filter(
        (fieldset) => !excludedBlocks.includes(fieldset.type),
      );
    }

    if (fieldConfig.fieldsets) {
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

    const { generateKirbyLayoutsSchema } = await loadAISDK();
    return generateKirbyLayoutsSchema(currentFieldsets, fieldConfig);
  }

  function normalizeLayout(layout: Partial<KirbyLayout>) {
    layout.id ??= crypto.randomUUID();
    layout.attrs ??= [];
    layout.columns = (layout.columns ?? []).map((column) => {
      column.id ??= crypto.randomUUID();
      column.width ??= "1/1";
      column.blocks = (column.blocks ?? []).map(normalizeBlock);
      return column;
    });

    return layout as KirbyLayout;
  }

  return {
    getZodSchema,
    normalizeLayout,
  };
}

function normalizeBlock(block: Partial<KirbyBlock>) {
  block.isHidden ??= false;
  block.id ??= crypto.randomUUID();
  return block as KirbyBlock;
}
