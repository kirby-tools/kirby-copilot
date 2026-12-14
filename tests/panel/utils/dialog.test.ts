import { afterEach, expect, it, vi } from "vitest";
import { usePromptDialogState } from "../../../src/panel/composables/prompt-dialog-state";
import { openPromptDialog } from "../../../src/panel/utils/dialog";

const panel = {
  dialog: { open: vi.fn(), close: vi.fn() },
};

vi.mock("kirbyuse", async () => {
  const { baseKirbyuseMock } = await import("../helpers/mock-kirbyuse");
  return { ...baseKirbyuseMock(), usePanel: () => panel };
});

afterEach(() => {
  usePromptDialogState().reset();
});

it("openPromptDialog drops the untouched userPrompt of the dialog before", () => {
  const { prompt } = usePromptDialogState();

  openPromptDialog({ userPrompt: "Summarize the page" });
  openPromptDialog();

  expect(prompt.value).toBe("");
});

it("openPromptDialog drops an untouched prompt set through predefinePrompt", () => {
  const { prompt, predefinePrompt } = usePromptDialogState();

  openPromptDialog();
  predefinePrompt("Write a teaser");
  openPromptDialog();

  expect(prompt.value).toBe("");
});

it("openPromptDialog keeps a draft the editor typed", () => {
  const { prompt } = usePromptDialogState();

  openPromptDialog({ userPrompt: "Summarize the page" });
  prompt.value = "Summarize the page in German";
  openPromptDialog();

  expect(prompt.value).toBe("Summarize the page in German");
});
