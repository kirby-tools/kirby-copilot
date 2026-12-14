import type { PromptContext } from "../types";
import { ref } from "kirbyuse";
import { createGlobalState } from "./state";

export const usePromptDialogState = createGlobalState(() => {
  const prompt = ref("");
  // A predefined prompt is no draft of the editor.
  let predefinedPrompt = "";
  const files = ref<File[]>([]);
  const selectedFieldNames = ref<string[]>([]);
  const insertOption = ref<NonNullable<PromptContext["insertMode"]>>("replace");

  function reset(initialPrompt = "") {
    predefinePrompt(initialPrompt);
    files.value = [];
    resetSelection();
  }

  function predefinePrompt(text: string) {
    predefinedPrompt = text;
    prompt.value = text;
  }

  function dropUntouchedPredefinedPrompt() {
    if (prompt.value === predefinedPrompt) prompt.value = "";
    predefinedPrompt = "";
  }

  function resetSelection() {
    selectedFieldNames.value = [];
    insertOption.value = "replace";
  }

  return {
    prompt,
    files,
    selectedFieldNames,
    insertOption,
    reset,
    resetSelection,
    predefinePrompt,
    dropUntouchedPredefinedPrompt,
  };
});
