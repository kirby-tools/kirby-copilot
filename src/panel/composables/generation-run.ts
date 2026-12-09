import type { LogLevel as LogLevelIndex } from 'kirbyuse'
import type { LogLevel } from '../constants'
import type { ConversationMessage } from './ai'
import { usePanel } from 'kirbyuse'
import {
  DEFAULT_LOG_LEVEL,
  DEFAULT_SYSTEM_PROMPT,
  FOLLOW_UP_SYSTEM_PROMPT,
  LOG_LEVELS,
  STORAGE_KEY_PREFIX,
} from '../constants'
import { handleStreamError } from '../utils/error'
import { resolveEditorPrompt, useStreamText } from './ai'
import { usePluginContext } from './plugin'

export type GenerationStreamOptions = Omit<
  Parameters<typeof useStreamText>[0],
  'abortSignal' | 'logLevel'
> & {
  /** Text selected in a field, sent as is next to the editor prompt. */
  selection?: string
  /** Per-run override of the global `logLevel` option. */
  logLevel?: LogLevel
}

export interface GenerationRun {
  /**
   * Promise that settles when the run has finished, was aborted, or failed. A
   * finished run resolves with the messages it adds to a conversation history.
   */
  done: Promise<ConversationMessage[] | undefined>
  abort: () => void
}

export interface GenerationRunOptions {
  /**
   * Whether to abort the run when the user presses Escape. Callers that open a
   * prompt dialog must start the run only after the dialog has closed, so
   * Escape-to-cancel-dialog never reaches this listener.
   */
  escapeToAbort?: boolean
}

export interface TextGenerationSink {
  write: (delta: string) => void | Promise<void>
  /**
   * Persists the final text once the stream completed; skipped when aborted.
   * `false` reports that Kirby refused the save.
   */
  persistFinal?: () => boolean | void | Promise<boolean | void>
}

export interface StructuredGenerationSink {
  writePartial: (partial: unknown) => void | Promise<void>
  /**
   * Persists the validated final output; skipped when aborted. `false`
   * reports that Kirby refused the save.
   */
  persistFinal: (final: unknown) => boolean | void | Promise<boolean | void>
}

let hasActiveRun = false

export function ensurePlaygroundApiKey(): boolean {
  if (!__PLAYGROUND__ || window.location.hostname.includes('localhost')) {
    return true
  }

  if (sessionStorage.getItem(`${STORAGE_KEY_PREFIX}apiKey`)) {
    return true
  }

  usePanel().notification.error('Please set your API key in the playground settings.')
  return false
}

export function notifyRunInProgress() {
  const panel = usePanel()
  panel.notification.info(panel.t('johannschopplich.copilot.notification.running'))
}

export function runTextGeneration({
  streamOptions,
  sink,
  ...runOptions
}: GenerationRunOptions & {
  streamOptions: GenerationStreamOptions
  sink: TextGenerationSink
}): GenerationRun | undefined {
  return startGenerationRun(runOptions, async (signal) => {
    const resolvedOptions = await resolveStreamOptions(streamOptions)
    const { textStream } = await useStreamText({ ...resolvedOptions, abortSignal: signal })
    let text = ''

    for await (const delta of textStream) {
      if (signal.aborted) return
      text += delta
      await sink.write(delta)
    }

    if (signal.aborted) return
    if ((await sink.persistFinal?.()) === false) return

    return toConversationMessages(resolvedOptions, text)
  })
}

export function runStructuredGeneration({
  streamOptions,
  sink,
  ...runOptions
}: GenerationRunOptions & {
  streamOptions: GenerationStreamOptions & {
    output: NonNullable<GenerationStreamOptions['output']>
  }
  sink: StructuredGenerationSink
}): GenerationRun | undefined {
  return startGenerationRun(runOptions, async (signal) => {
    const resolvedOptions = await resolveStreamOptions(streamOptions)
    const { partialOutputStream, output: finalOutput } = await useStreamText({
      ...resolvedOptions,
      abortSignal: signal,
    })

    // A run that fails or is aborted rejects `finalOutput` before the loop
    // below reaches it, which would surface as an unhandled rejection.
    finalOutput.catch(() => {})

    for await (const partialOutput of partialOutputStream) {
      if (signal.aborted) return
      await sink.writePartial(partialOutput)
    }

    if (signal.aborted) return

    const structuredOutput = await finalOutput

    // Abort must never reach the persisting write.
    if (signal.aborted) return
    if ((await sink.persistFinal(structuredOutput)) === false) return

    return toConversationMessages(resolvedOptions, JSON.stringify(structuredOutput))
  })
}

function startGenerationRun(
  { escapeToAbort = false }: GenerationRunOptions,
  // Resolves with nothing for a run that was aborted or whose save Kirby
  // refused: for a lock, which its dialog explains, or for a newer save that
  // took over.
  execute: (signal: AbortSignal) => Promise<ConversationMessage[] | undefined>,
): GenerationRun | undefined {
  if (hasActiveRun) {
    notifyRunInProgress()
    return
  }

  hasActiveRun = true

  const abortController = new AbortController()
  const { signal } = abortController

  const handleEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      abortController.abort()
    }
  }

  const done = (async () => {
    const panel = usePanel()
    panel.isLoading = true
    if (escapeToAbort) document.addEventListener('keydown', handleEscape)

    try {
      const messages = await execute(signal)
      if (signal.aborted || !messages) return

      panel.notification.success({
        icon: 'check',
        message: panel.t('johannschopplich.copilot.notification.success'),
      })

      return messages
    } catch (error) {
      if (signal.aborted) return
      await handleStreamError(error as Error)
    } finally {
      if (escapeToAbort) document.removeEventListener('keydown', handleEscape)
      hasActiveRun = false
      panel.isLoading = false
    }
  })()

  return {
    done,
    abort: () => abortController.abort(),
  }
}

async function resolveStreamOptions({
  systemPrompt,
  logLevel,
  ...streamOptions
}: GenerationStreamOptions) {
  const { config } = await usePluginContext()

  return {
    ...streamOptions,
    ...(await resolveEditorPrompt({
      ...streamOptions,
      systemPrompt: [
        systemPrompt || config.systemPrompt || DEFAULT_SYSTEM_PROMPT,
        streamOptions.history?.length && FOLLOW_UP_SYSTEM_PROMPT,
      ]
        .filter(Boolean)
        .join('\n\n'),
    })),
    logLevel: LOG_LEVELS.indexOf(
      logLevel && LOG_LEVELS.includes(logLevel) ? logLevel : (config.logLevel ?? DEFAULT_LOG_LEVEL),
    ) as LogLevelIndex,
  }
}

function toConversationMessages(
  { userPrompt, files }: { userPrompt: string; files?: File[] },
  answer: string,
): ConversationMessage[] {
  return [
    { role: 'user', content: userPrompt, files },
    { role: 'assistant', content: answer },
  ]
}
