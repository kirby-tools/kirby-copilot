import type { WriterMarkContext, WriterMarkExtension } from "kirby-types";
import type { EditorState, Transaction } from "prosemirror-state";
import type { EditorModule } from "../../utils/editor";
import { loadEditorModule } from "../../utils/editor";
import { streamTextToField } from "../shared";

interface CopilotMark extends WriterMarkExtension {
  _insertText: (
    tr: Transaction,
    text: string,
    cursorPosition: number,
    context: WriterMarkContext,
    editorModule: EditorModule,
  ) => {
    tr: Transaction;
    newPosition: number;
  };
  _openPromptDialog: (context: WriterMarkContext) => Promise<void>;
}

export const copilot: CopilotMark = {
  get name() {
    return "copilot";
  },

  get button() {
    return {
      icon: "sparkling",
      label: window.panel.t("johannschopplich.copilot.label"),
    };
  },

  commands(this: CopilotMark, context: WriterMarkContext) {
    return () => this._openPromptDialog(context);
  },

  keys(this: CopilotMark, context: WriterMarkContext) {
    return {
      "Mod-.": () => {
        this._openPromptDialog(context);
        return true;
      },
    };
  },

  _insertText(
    this: CopilotMark,
    tr: Transaction,
    text: string,
    cursorPosition: number,
    context: WriterMarkContext,
    { DOMParser }: EditorModule,
  ) {
    const position = cursorPosition;

    if (/^\n+$/.test(text)) {
      if (text.length >= 2) {
        const node = this.editor!.options.inline
          ? [
              context.schema.nodes.hardBreak!.create(),
              context.schema.nodes.hardBreak!.create(),
            ]
          : context.schema.nodes.paragraph!.create();
        tr = tr.replaceWith(position, position, node);
        return { tr, newPosition: position + 2 };
      }

      tr = tr.replaceWith(
        position,
        position,
        context.schema.nodes.hardBreak!.create(),
      );
      return { tr, newPosition: position + 1 };
    }

    // The stream is chunked by `createHtmlChunking`, so an opening bracket
    // always comes with its complete element – never a half tag.
    if (text.includes("<")) {
      try {
        // Match Kirby's pattern: https://github.com/getkirby/kirby/blob/42cd286dab62d87a331e53abfe103e4fba118dd6/panel/src/components/Forms/Writer/Editor.js#L100
        const htmlString = `<div>${text}</div>`;
        const element = new window.DOMParser().parseFromString(
          htmlString,
          "text/html",
        ).body.firstElementChild;

        const parser = DOMParser.fromSchema(context.schema);
        const slice = parser.parseSlice(element!);

        const sizeBefore = tr.doc.content.size;
        tr = tr.replaceRange(position, position, slice);
        const sizeAfter = tr.doc.content.size;
        return { tr, newPosition: position + (sizeAfter - sizeBefore) };
      } catch (error) {
        console.error("Failed to parse HTML:", error);
      }
    }

    tr = tr.setStoredMarks([]).insertText(text, position);
    return { tr, newPosition: position + text.length };
  },

  async _openPromptDialog(this: CopilotMark, context: WriterMarkContext) {
    // Loaded up front, so each streamed chunk inserts synchronously.
    const editorModule = await loadEditorModule();
    const { state } = this.editor!;
    const { from, to } = state.selection;

    let currentSelection = "";
    if (from !== to) {
      const fragment = state.doc.slice(from, to).content;
      currentSelection = normalizeHtmlToRichText(
        this.editor!.getHTML(fragment),
      );
    }

    // Clear the DOM selection before the dialog opens, like Kirby's link
    // dialog (getkirby/kirby#8288): Chromium crashes when a scrollable modal
    // dialog opens over a live editor selection. Insertion reads the editor
    // state selection, which stays intact.
    // TODO: Remove once Chromium fixes the underlying crash.
    window.getSelection()?.removeAllRanges();

    let cursorPosition: number;
    let hasDeletedSelection = false;
    let isFirstInsertion = true;

    const appendText = (text: string) => {
      const { state, view } = this.editor!;

      if (isFirstInsertion) {
        cursorPosition = state.selection.to;
        isFirstInsertion = false;
      }

      const { tr: newTr, newPosition } = this._insertText(
        state.tr,
        text,
        cursorPosition,
        context,
        editorModule,
      );

      cursorPosition = newPosition;
      view.dispatch(newTr);
    };

    const replaceText = (text: string) => {
      const { state, view } = this.editor!;
      let tr = state.tr;

      if (!hasDeletedSelection) {
        const isFullSelection = isEntireDocumentSelected(state);
        const { from, to } = state.selection;
        tr = tr.deleteRange(from, to);
        // Required for ProseMirror's 1-based position system.
        cursorPosition = isFullSelection ? 1 : from;
        hasDeletedSelection = true;
      }

      const { tr: newTr, newPosition } = this._insertText(
        tr,
        text,
        cursorPosition,
        context,
        editorModule,
      );
      cursorPosition = newPosition;
      view.dispatch(newTr);
    };

    streamTextToField(currentSelection, {
      responseFormat: "rich-text",
      replaceText,
      appendText,
      textBefore: state.doc.textBetween(to - 1, to),
    });
  },
};

function isEntireDocumentSelected(state: EditorState) {
  const { from, to } = state.selection;
  return from <= 1 && to >= state.doc.content.size - 1;
}

function normalizeHtmlToRichText(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p>/gi, "\n\n")
    .replace(/^<p>|<\/p>$/gi, "");
}
