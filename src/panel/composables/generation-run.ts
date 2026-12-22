import type { LogLevel as LogLevelIndex } from "kirbyuse";
import type { LogLevel } from "../constants";
import { usePanel } from "kirbyuse";
import {
  DEFAULT_LOG_LEVEL,
  DEFAULT_SYSTEM_PROMPT,
  LOG_LEVELS,
  STORAGE_KEY_PREFIX,
} from "../constants";
import { handleStreamError } from "../utils/error";
import { resolveEditorPrompt, useStreamText } from "./ai";
import { usePluginContext } from "./plugin";

type StreamTextOptions = Omit<
  Parameters<typeof useStreamText>[0],
  "abortSignal" | "logLevel"
> & {
  /** Text selected in a field, sent as is next to the editor prompt. */
  selection?: string;
  /** Per-run override of the global `logLevel` option. */
  logLevel?: LogLevel;
};

export interface GenerationRun {
  /** Promise that settles when the run has finished, was aborted, or failed. */
  done: Promise<void>;
  abort: () => void;
}

export interface GenerationRunOptions {
  /**
   * Whether to abort the run when the user presses Escape. Callers that open a
   * prompt dialog must start the run only after the dialog has closed, so
   * Escape-to-cancel-dialog never reaches this listener.
   */
  escapeToAbort?: boolean;
}

export interface TextGenerationSink {
  write: (delta: string) => void | Promise<void>;
  /**
   * Persists the final text once the stream completed; skipped when aborted.
   * `false` reports that Kirby refused the save.
   */
  persistFinal?: () => boolean | void | Promise<boolean | void>;
}

export interface StructuredGenerationSink {
  writePartial: (partial: unknown) => void | Promise<void>;
  /**
   * Persists the validated final output; skipped when aborted. `false`
   * reports that Kirby refused the save.
   */
  persistFinal: (final: unknown) => boolean | void | Promise<boolean | void>;
}

let hasActiveRun = false;

export function ensurePlaygroundApiKey(): boolean {
  if (!__PLAYGROUND__ || window.location.hostname.includes("localhost")) {
    return true;
  }

  if (sessionStorage.getItem(`${STORAGE_KEY_PREFIX}apiKey`)) {
    return true;
  }

  usePanel().notification.error(
    "Please set your API key in the playground settings.",
  );
  return false;
}

export function runTextGeneration({
  streamOptions,
  sink,
  ...runOptions
}: GenerationRunOptions & {
  streamOptions: StreamTextOptions;
  sink: TextGenerationSink;
}): GenerationRun | undefined {
  return startGenerationRun(runOptions, async (signal) => {
    const { textStream } = await useStreamText({
      ...(await resolveStreamOptions(streamOptions)),
      abortSignal: signal,
    });

    let text = "";

    for await (const delta of textStream) {
      if (signal.aborted) return;

      const isFirstText = isEmptyOutput(text);
      text += delta;

      // A blank result is never written, so the whitespace a text opens with
      // waits for the text that follows it.
      if (isEmptyOutput(text)) continue;

      await sink.write(isFirstText ? text : delta);
    }

    if (signal.aborted) return;
    if (isEmptyOutput(text)) return notifyEmptyOutput();

    return sink.persistFinal?.();
  });
}

export function runStructuredGeneration({
  streamOptions,
  sink,
  ...runOptions
}: GenerationRunOptions & {
  streamOptions: StreamTextOptions & {
    output: NonNullable<StreamTextOptions["output"]>;
  };
  sink: StructuredGenerationSink;
}): GenerationRun | undefined {
  return startGenerationRun(runOptions, async (signal) => {
    const { partialOutputStream, output: finalOutput } = await useStreamText({
      ...(await resolveStreamOptions(streamOptions)),
      abortSignal: signal,
    });

    // A run that fails or is aborted rejects `finalOutput` before the loop
    // below reaches it, which would surface as an unhandled rejection.
    finalOutput.catch(() => {});

    for await (const partialOutput of partialOutputStream) {
      if (signal.aborted) return;
      if (isEmptyOutput(partialOutput)) continue;

      await sink.writePartial(partialOutput);
    }

    if (signal.aborted) return;

    const structuredOutput = await finalOutput;

    // Abort must never reach the persisting write.
    if (signal.aborted) return;
    if (isEmptyOutput(structuredOutput)) return notifyEmptyOutput();

    return sink.persistFinal(structuredOutput);
  });
}

function isEmptyOutput(output: unknown): boolean {
  if (output == null) return true;
  if (typeof output === "string") return output.trim() === "";
  if (Array.isArray(output)) return output.every(isEmptyOutput);
  if (typeof output === "object")
    return Object.values(output).every(isEmptyOutput);

  return false;
}

function notifyEmptyOutput(): false {
  const panel = usePanel();
  panel.notification.info(
    panel.t("johannschopplich.copilot.notification.empty"),
  );

  return false;
}

function startGenerationRun(
  { escapeToAbort = false }: GenerationRunOptions,
  execute: (signal: AbortSignal) => Promise<boolean | void>,
): GenerationRun | undefined {
  if (hasActiveRun) {
    const panel = usePanel();
    panel.notification.info(
      panel.t("johannschopplich.copilot.notification.running"),
    );
    return;
  }

  hasActiveRun = true;

  const abortController = new AbortController();
  const { signal } = abortController;

  const handleEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      abortController.abort();
    }
  };

  const done = (async () => {
    const panel = usePanel();
    panel.isLoading = true;
    if (escapeToAbort) document.addEventListener("keydown", handleEscape);

    try {
      const isPersisted = await execute(signal);

      // Nothing was saved: the result was empty, or Kirby refused the save
      // for a lock, which its dialog explains, or for a newer save that took
      // over.
      if (signal.aborted || isPersisted === false) return;

      panel.notification.success({
        icon: "check",
        message: panel.t("johannschopplich.copilot.notification.success"),
      });
    } catch (error) {
      if (signal.aborted) return;
      await handleStreamError(error as Error);
    } finally {
      if (escapeToAbort) document.removeEventListener("keydown", handleEscape);
      hasActiveRun = false;
      panel.isLoading = false;
    }
  })();

  return {
    done,
    abort: () => abortController.abort(),
  };
}

async function resolveStreamOptions({
  systemPrompt,
  logLevel,
  ...streamOptions
}: StreamTextOptions) {
  const { config } = await usePluginContext();

  return {
    ...streamOptions,
    ...(await resolveEditorPrompt({
      ...streamOptions,
      systemPrompt:
        systemPrompt || config.systemPrompt || DEFAULT_SYSTEM_PROMPT,
    })),
    logLevel: LOG_LEVELS.indexOf(
      logLevel && LOG_LEVELS.includes(logLevel)
        ? logLevel
        : (config.logLevel ?? DEFAULT_LOG_LEVEL),
    ) as LogLevelIndex,
  };
}
