import type { TextareaButton, TextareaToolbarContext } from "kirby-types";
import { streamTextToField } from "../shared";

export const copilot: TextareaButton = {
  icon: "sparkling",
  get label() {
    return window.panel.t("johannschopplich.copilot.label");
  },
  shortcut: ".",

  click(this: TextareaToolbarContext) {
    let currentSelection = "";
    let textBefore = "";

    // Extract current selection.
    this.command("insert", (input: HTMLTextAreaElement, selection: string) => {
      currentSelection = selection;
      textBefore = input.value.slice(0, input.selectionEnd);
      return selection;
    });

    let isFirstInsertion = true;
    const appendText = (text: string) => {
      this.command("insert", (input: any, selection: string) => {
        if (isFirstInsertion) {
          isFirstInsertion = false;
          // Concatenating space is handled by the generator function.
          return selection + text;
        }

        return text;
      });
    };

    const replaceText = (text: string) => {
      this.command("insert", () => text);
    };

    streamTextToField(currentSelection, {
      responseFormat: "markdown",
      appendText,
      replaceText,
      textBefore,
    });
  },
};
