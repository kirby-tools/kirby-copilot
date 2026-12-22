<script lang="ts">
import type { LicenseStatus } from "@kirby-tools/licensing";
import type {
  KirbyBlocksFieldProps,
  KirbyFieldProps,
  KirbyLayoutFieldProps,
} from "kirby-types";
import type z from "zod";
import type { LogLevel } from "../../constants";
import type { PluginConfig } from "../../types";
import { LicensingButtonGroup } from "@kirby-tools/licensing/components";
import {
  computed,
  isKirby5,
  nextTick,
  onBeforeUnmount,
  ref,
  useContent,
  useI18n,
  usePanel,
  useSection,
  watch,
} from "kirbyuse";
import { section } from "kirbyuse/props";
import { isObject } from "utilful";
import {
  createValueNormalizer,
  ensurePlaygroundApiKey,
  runStructuredGeneration,
  runTextGeneration,
  useBlocks,
  useLayouts,
  usePluginContext,
} from "../../composables";
import {
  SUPPORTED_FILE_MIME_TYPES,
  SUPPORTED_IMAGE_MIME_TYPES,
} from "../../constants";
import {
  getHashedStorageKey,
  getResponseFormat,
  loadAISDK,
  openFilePicker,
  withAppendedText,
} from "../../utils";

const propsDefinition = {
  ...section,
};

export default {
  inheritAttrs: false,
};
</script>

<script setup lang="ts">
const props = defineProps(propsDefinition);

const _isKirby5 = isKirby5();
const panel = usePanel();
const { t } = useI18n();
const {
  currentContent,
  isEditable: isContentEditable,
  update: updateContent,
} = useContent();

// #region Section props
const label = ref<string>();
const field = ref<KirbyFieldProps>();
const isFieldTranslatable = ref(true);
const userPrompt = ref<string>();
const systemPrompt = ref<string>();
const icon = ref<string>();
const theme = ref<string>();
const size = ref<string>();
const logLevel = ref<LogLevel>();

const modelFile = ref<{ mime: string; url: string }>();
const help = ref<string>();
// #endregion

// #region Runtime state
const config = ref<PluginConfig>();
const isInitialized = ref(false);
const isGenerating = ref(false);
const isDetailsOpen = ref(false);
const detailsElement = ref<HTMLDetailsElement>();
const currentPrompt = ref<string>();
const currentFieldContent = ref<any>();
const permissions = ref<string[]>([]);
const files = ref<File[]>([]);
const licenseStatus = ref<LicenseStatus>();
const isStorageEnabled = ref(false);

let storageKey: string;
let activeRun: ReturnType<typeof runTextGeneration>;
let isAbortRequested = false;
// #endregion

const canUndo = computed(
  () => !isGenerating.value && currentFieldContent.value !== undefined,
);

watch(currentPrompt, (value) => {
  if (!isInitialized.value) return;
  if (!isStorageEnabled.value) return;
  // The stored prompt belongs to the editable sections of the same field.
  if (!permissions.value.includes("edit")) return;

  if (value && value !== userPrompt.value) {
    localStorage.setItem(`${storageKey}$prompt`, value);
  } else if (!value || value === userPrompt.value) {
    localStorage.removeItem(`${storageKey}$prompt`);
  }
});

watch(isDetailsOpen, (value) => {
  if (!isInitialized.value) return;
  if (!isStorageEnabled.value) return;

  if (value) {
    localStorage.setItem(`${storageKey}$open`, "true");
  } else {
    localStorage.removeItem(`${storageKey}$open`);
  }
});

(async () => {
  const { load } = useSection();
  const [context, response] = await Promise.all([
    usePluginContext(),
    load({
      parent: props.parent!,
      name: props.name!,
    }),
  ]);

  label.value = t(response.label) || panel.t("johannschopplich.copilot.label");
  field.value = response.field ?? undefined;
  isFieldTranslatable.value = response.isFieldTranslatable;
  userPrompt.value = response.userPrompt ?? undefined;
  systemPrompt.value = response.systemPrompt ?? undefined;
  if (response.editable === true) permissions.value.push("edit");
  if (response.files === true) permissions.value.push("files");
  icon.value = response.icon;
  theme.value = response.theme || "notice-icon";
  size.value = response.size || "md";
  logLevel.value = response.logLevel ?? undefined;
  help.value = response.help ? t(response.help) : undefined;
  config.value = context.config;
  licenseStatus.value = __PLAYGROUND__ ? "active" : context.licenseStatus;

  if (response.files === "auto" && response.modelFile) {
    modelFile.value = response.modelFile;
  }

  if (response.storage && field.value?.name) {
    isStorageEnabled.value = true;
    storageKey = getHashedStorageKey(
      panel.view.path,
      field.value.name.toLowerCase(),
    );
  }

  // Storage only decides whether a previous session overrides the defaults.
  // Without a textarea, a stored prompt would run hidden from the editor.
  currentPrompt.value =
    (isStorageEnabled.value &&
      response.editable === true &&
      localStorage.getItem(`${storageKey}$prompt`)) ||
    userPrompt.value ||
    "";
  isDetailsOpen.value =
    (isStorageEnabled.value &&
      localStorage.getItem(`${storageKey}$open`) === "true") ||
    response.open;

  nextTick(() => {
    if (detailsElement.value && isDetailsOpen.value) {
      detailsElement.value.open = true;
    }
  });

  isInitialized.value = true;
})();

// Keep this synchronous – an unmount before the async setup resolves would
// run `off` first, which mitt silently ignores.
panel.events.on("view.save", onModelSave);

onBeforeUnmount(() => {
  panel.events.off("view.save", onModelSave);
});

async function generate() {
  if (isGenerating.value) return;
  if (!ensurePlaygroundApiKey()) return;

  if (!currentPrompt.value) {
    panel.notification.info(panel.t("johannschopplich.copilot.prompt.empty"));
    return;
  }

  if (!field.value) return;

  const fieldName = field.value.name.toLowerCase();

  isGenerating.value = true;
  isAbortRequested = false;

  const viewPath = panel.view.path;
  const languageCode = panel.language.code;

  try {
    let runFiles: File[];

    try {
      runFiles = [...files.value, ...(await loadModelFiles())];
    } catch (error) {
      panel.notification.error(error as Error);
      return;
    }

    if (isAbortRequested) return;

    // Another view or content language took over while the image loaded.
    if (panel.view.path !== viewPath || panel.language.code !== languageCode)
      return;

    currentFieldContent.value = currentContent.value[fieldName];

    const { getZodSchema: getBlocksZodSchema } = useBlocks();
    const { getZodSchema: getLayoutZodSchema } = useLayouts();
    const { Output } = await loadAISDK();

    // Handle layouts and blocks by streaming the object.
    if (field.value.type === "layout" || field.value.type === "blocks") {
      const structuredField = field.value;
      const normalizeValue = await createValueNormalizer();
      const schema =
        field.value.type === "layout"
          ? await getLayoutZodSchema(field.value as KirbyLayoutFieldProps)
          : await getBlocksZodSchema(field.value as KirbyBlocksFieldProps);

      activeRun = runStructuredGeneration({
        streamOptions: {
          userPrompt: currentPrompt.value,
          systemPrompt: systemPrompt.value,
          output: Output.array({ element: schema as z.ZodObject }),
          files: runFiles,
          logLevel: logLevel.value,
        },
        escapeToAbort: true,
        sink: {
          writePartial: async (partialOutput) => {
            if (!partialOutput || !Array.isArray(partialOutput)) return;

            await updateContent(
              {
                [fieldName]: [
                  ...currentFieldContent.value,
                  ...normalizeValue(structuredField, partialOutput),
                ],
              },
              // Disable saving content to storage in Kirby 5.
              false,
            );
          },
          persistFinal: (structuredOutput) =>
            updateContent({
              [fieldName]: [
                ...currentFieldContent.value,
                ...normalizeValue(
                  structuredField,
                  (structuredOutput as unknown[]) ?? [],
                ),
              ],
            }),
        },
      });
    } else {
      const responseFormat = getResponseFormat(field.value.type);
      let text = "";

      activeRun = runTextGeneration({
        streamOptions: {
          userPrompt: currentPrompt.value,
          systemPrompt: systemPrompt.value,
          responseFormat,
          files: runFiles,
          logLevel: logLevel.value,
        },
        escapeToAbort: true,
        sink: {
          write: async (textPart) => {
            text += textPart;

            await updateContent(
              {
                [fieldName]: withAppendedText(currentFieldContent.value, text),
              },
              // Disable saving content to storage in Kirby 5.
              false,
            );
          },
          persistFinal: () =>
            updateContent({
              [fieldName]: withAppendedText(currentFieldContent.value, text),
            }),
        },
      });
    }

    // The Stop button goes live with `isGenerating`, but the run only exists
    // once the SDK chunk and any schema request have loaded.
    if (isAbortRequested) activeRun?.abort();

    await activeRun?.done;
  } finally {
    isGenerating.value = false;
    activeRun = undefined;
  }
}

/**
 * Loads the image a file view attaches with `files: auto`. It is only ever
 * sent, never shown, so it waits for the run that needs it.
 */
async function loadModelFiles(): Promise<File[]> {
  if (
    !modelFile.value ||
    !SUPPORTED_IMAGE_MIME_TYPES.includes(modelFile.value.mime)
  ) {
    return [];
  }

  const { mime, url } = modelFile.value;
  const response = await fetch(url);
  const filename = url.split("/").pop() || "file";

  if (!response.ok) {
    throw new Error(`Failed to load ${filename} (${response.status})`);
  }

  return [new File([await response.blob()], filename, { type: mime })];
}

function abort() {
  isAbortRequested = true;
  activeRun?.abort();
  activeRun = undefined;
}

function undo() {
  if (!field.value) return;
  updateContent({
    [field.value.name.toLowerCase()]: currentFieldContent.value,
  });
  currentFieldContent.value = undefined;
}

async function pickFiles() {
  const selectedFiles = await openFilePicker({
    accept: SUPPORTED_FILE_MIME_TYPES.join(","),
  });
  files.value = [...files.value, ...selectedFiles];
}

function onModelSave() {
  if (canUndo.value) {
    currentFieldContent.value = undefined;
  }
}
</script>

<template>
  <k-section v-if="isInitialized" class="k-copilot-section" :label="label">
    <template v-if="licenseStatus !== undefined" slot="options">
      <LicensingButtonGroup
        label="Kirby Copilot"
        api-namespace="__copilot__"
        :license-status="licenseStatus"
        pricing-url="https://kirby.tools/copilot/buy"
      />
    </template>

    <k-box v-if="!config.providers?.[config.provider]?.model" theme="empty">
      <k-text>
        Missing
        <code>model</code>
        property in the
        <code>{{
          `johannschopplich.copilot.providers.${config.provider}`
        }}</code>
        global configuration.
      </k-text>
    </k-box>
    <k-box
      v-else-if="
        !field ||
        typeof field === 'string' ||
        (isObject(field) && !(field?.name.toLowerCase() in currentContent))
      "
      theme="empty"
    >
      <k-text>
        The <code>{{ field?.name ?? field }}</code> field does not exist in the
        current model.
      </k-text>
    </k-box>
    <k-box
      v-else-if="!permissions.includes('edit') && !userPrompt"
      theme="empty"
    >
      <k-text>
        If the user prompt cannot be edited by the user, a default
        <code>userPrompt</code> has to be set in the section configuration.
      </k-text>
    </k-box>
    <div v-else class="[&>*+*]:kai-mt-[var(--spacing-4)]">
      <k-button-group layout="collapsed">
        <k-button
          :icon="isGenerating ? 'loader' : icon"
          :text="panel.t('johannschopplich.copilot.generate')"
          :theme="theme"
          variant="filled"
          :size="size"
          :disabled="isGenerating || !isContentEditable || !isFieldTranslatable"
          @click="generate()"
        />
        <k-button
          v-if="isGenerating"
          icon="cancel"
          :text="panel.t('johannschopplich.copilot.stop')"
          theme="notice"
          variant="filled"
          :size="size"
          @click="abort()"
        />
        <k-button
          v-if="canUndo"
          icon="undo"
          :text="panel.t('johannschopplich.copilot.undo')"
          variant="filled"
          :size="size"
          @click="undo()"
        />
      </k-button-group>

      <details
        v-if="permissions.length > 0"
        ref="detailsElement"
        @toggle="isDetailsOpen = $event.target.open"
      >
        <summary>
          {{
            [
              ...(permissions.includes("edit")
                ? [panel.t("johannschopplich.copilot.prompt.label")]
                : []),
              ...(permissions.includes("files")
                ? [panel.t("johannschopplich.copilot.context")]
                : []),
            ].join(", ")
          }}
        </summary>

        <div
          class="kai-mt-[var(--spacing-3)] [&>*+*]:kai-mt-[var(--spacing-2)]"
        >
          <div v-if="permissions.includes('edit')" class="kai-text-right">
            <k-input
              :key="isDetailsOpen ? 1 : 0"
              :value="currentPrompt"
              class="kai-mb-[var(--spacing-1)]"
              :placeholder="
                panel.t('johannschopplich.copilot.prompt.placeholder')
              "
              type="textarea"
              :buttons="false"
              :counter="false"
              @input="currentPrompt = $event"
            />
            <k-button
              v-if="userPrompt && currentPrompt !== userPrompt"
              icon="undo"
              :text="panel.t('johannschopplich.copilot.context.reset')"
              variant="dimmed"
              size="xs"
              @click="currentPrompt = userPrompt"
            />
          </div>

          <k-button-group
            v-if="permissions.includes('files')"
            layout="collapsed"
          >
            <k-button
              icon="attachment"
              :text="panel.t('johannschopplich.copilot.files.select')"
              variant="filled"
              :badge="
                _isKirby5 && files.length > 0
                  ? {
                      theme: 'notice',
                      text: files.length,
                    }
                  : undefined
              "
              size="sm"
              class="!kai-rounded-[var(--button-rounded)]"
              @click="pickFiles()"
            />
            <k-button
              v-if="files.length > 0"
              :text="panel.t('johannschopplich.copilot.delete')"
              variant="dimmed"
              size="sm"
              @click="files = []"
            />
          </k-button-group>
          <k-box v-else-if="modelFile" theme="none">
            <k-text>
              {{
                panel.t(
                  `johannschopplich.copilot.context.file.${
                    SUPPORTED_IMAGE_MIME_TYPES.includes(modelFile.mime)
                      ? "model"
                      : "unsupported"
                  }`,
                )
              }}
            </k-text>
          </k-box>
        </div>
      </details>
    </div>

    <footer v-if="help" class="kai-mt-[var(--spacing-2)]">
      <k-text class="k-help" :html="help" />
    </footer>
  </k-section>
</template>

<style>
[data-locked="true"] .k-copilot-section {
  opacity: 0.2;
  pointer-events: none;
}
</style>
