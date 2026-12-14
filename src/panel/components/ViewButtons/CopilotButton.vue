<script setup lang="ts">
import type {
  KirbyBlocksFieldProps,
  KirbyFieldProps,
  KirbyLayoutFieldProps,
} from "kirby-types";
import type { PropType } from "vue";
import type { z } from "zod";
import type { LogLevel } from "../../constants";
import type { PromptContext } from "../../types";
import { ref, useContent, usePanel } from "kirbyuse";
import {
  createValueNormalizer,
  ensurePlaygroundApiKey,
  getBlockSchemaContext,
  runStructuredGeneration,
  useBlocks,
  useLayouts,
  useModelFields,
} from "../../composables";
import { PLUGIN_BUTTON_OPTIONS_API_ROUTE } from "../../constants";
import { loadAISDK, openPromptDialog } from "../../utils";

const props = defineProps({
  label: String,
  userPrompt: String,
  systemPrompt: String,
  logLevel: String as PropType<LogLevel>,
  icon: {
    type: String,
    default: "sparkling",
  },
  theme: {
    type: String,
    default: "notice-icon",
  },
});

const panel = usePanel();
const {
  currentContent,
  isEditable: isContentEditable,
  update: updateContent,
} = useContent();
const { getWritableFields } = useModelFields();

const isGenerating = ref(false);
const isHovering = ref(false);
let activeRun: ReturnType<typeof runStructuredGeneration>;
let isAbortRequested = false;

function hasKirbyQuery(value: string | undefined) {
  return typeof value === "string" && value.includes("{{");
}

async function initPromptDialog() {
  if (isGenerating.value) return;

  if (!ensurePlaygroundApiKey()) return;

  const viewPath = panel.view.path;
  const languageCode = panel.language.code;
  const [fields, buttonOptions] = await Promise.all([
    getWritableFields(),
    // A view button's props reach the Panel unresolved, so the server resolves
    // the ones carrying a Kirby query.
    hasKirbyQuery(props.userPrompt) || hasKirbyQuery(props.systemPrompt)
      ? panel.api.get<{
          userPrompt: string | null;
          systemPrompt: string | null;
        }>(
          PLUGIN_BUTTON_OPTIONS_API_ROUTE,
          { path: viewPath },
          undefined,
          // Avoid showing Panel loading indicator.
          true,
        )
      : props,
  ]);

  if (fields.length === 0) {
    panel.notification.info(panel.t("johannschopplich.copilot.fields.empty"));
    return;
  }

  // The route answers `null` for a prop the blueprint doesn't set, like one
  // from `panel.viewButtons`, which the button then uses as written.
  const userPrompt = buttonOptions.userPrompt ?? props.userPrompt;
  const systemPrompt = buttonOptions.systemPrompt ?? props.systemPrompt;

  if (panel.view.path !== viewPath || panel.language.code !== languageCode)
    return;

  const promptContext = await openPromptDialog<PromptContext>({
    fields,
    userPrompt,
  });
  if (!promptContext) return;

  const { prompt, files, selectedFieldNames } = promptContext;
  const selectedFields = fields.filter((field) =>
    selectedFieldNames?.includes(field.name),
  );
  if (!prompt || selectedFields.length === 0) return;

  isGenerating.value = true;
  isAbortRequested = false;

  try {
    const { getZodSchema: getBlocksZodSchema } = useBlocks();
    const { getZodSchema: getLayoutZodSchema } = useLayouts();
    const { fieldToZodSchema, Output, z } = await loadAISDK();
    const blockSchemaContext = await getBlockSchemaContext();

    const fieldsSchema: Record<string, z.ZodType> = {};

    for (const field of selectedFields) {
      const schema =
        field.type === "layout"
          ? z.array(await getLayoutZodSchema(field as KirbyLayoutFieldProps))
          : field.type === "blocks"
            ? z.array(await getBlocksZodSchema(field as KirbyBlocksFieldProps))
            : fieldToZodSchema(field, blockSchemaContext);
      if (schema) fieldsSchema[field.name] = schema;
    }

    const _currentContent = { ...currentContent.value };
    const normalizeValue = await createValueNormalizer();

    activeRun = runStructuredGeneration({
      streamOptions: {
        userPrompt: prompt,
        systemPrompt,
        output: Output.object({ schema: z.object(fieldsSchema) }),
        files,
        logLevel: props.logLevel,
      },
      escapeToAbort: true,
      sink: {
        writePartial: async (partialOutput) => {
          if (!partialOutput) return;

          const updatedContent = processFieldValues({
            object: partialOutput as Record<string, unknown>,
            selectedFields,
            currentContent: _currentContent,
            normalizeValue,
          });

          if (Object.keys(updatedContent).length > 0) {
            await updateContent(
              updatedContent,
              // Disable saving content to storage in Kirby 5.
              false,
            );
          }
        },
        // Scalar field values are replaced ("fill these fields"), unlike the
        // section, which extends the current field value.
        persistFinal: async (structuredOutput) => {
          const finalContent = processFieldValues({
            object: structuredOutput as Record<string, unknown>,
            selectedFields,
            currentContent: _currentContent,
            normalizeValue,
          });

          return updateContent(finalContent);
        },
      },
    });

    // The Stop button goes live with `isGenerating`, but the run only exists
    // once the schemas and the SDK chunk have loaded.
    if (isAbortRequested) activeRun?.abort();

    await activeRun?.done;
  } finally {
    isGenerating.value = false;
    activeRun = undefined;
  }
}

function abort() {
  isAbortRequested = true;
  activeRun?.abort();
  activeRun = undefined;
}

function processFieldValues({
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
    // The model leaves a field as it is with `null`, an empty string, or an empty list.
    if (
      fieldValue == null ||
      fieldValue === "" ||
      (Array.isArray(fieldValue) && fieldValue.length === 0)
    ) {
      continue;
    }

    const currentFieldContent = currentContent[field.name] as unknown[];

    if (field.type === "layout" || field.type === "blocks") {
      if (Array.isArray(fieldValue)) {
        processedContent[field.name] = [
          ...currentFieldContent,
          ...normalizeValue(field, fieldValue),
        ];
      }
    } else {
      processedContent[field.name] = normalizeValue(field, fieldValue);
    }
  }

  return processedContent;
}
</script>

<template>
  <k-button
    :icon="
      isHovering && isGenerating ? 'cancel' : isGenerating ? 'loader' : icon
    "
    :text="label || panel.t('johannschopplich.copilot.label')"
    :theme="isHovering && isGenerating ? 'notice' : theme"
    variant="filled"
    size="sm"
    responsive
    :disabled="!isGenerating && !isContentEditable"
    @mouseenter.native="isHovering = true"
    @mouseleave.native="isHovering = false"
    @click="isHovering && isGenerating ? abort() : initPromptDialog()"
  >
  </k-button>
</template>
