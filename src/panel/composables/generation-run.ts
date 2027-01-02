import type { LogLevel as LogLevelIndex } from 'kirbyuse'
import type { LogLevel } from '../constants'
import type { ConversationMessage } from './ai'
import { usePanel } from 'kirbyuse'
import {
  DEFAULT_LOG_LEVEL,
  DEFAULT_SYSTEM_PROMPT,
  FOLLOW_UP_SYSTEM_PROMPT,
  LOG_LEVELS,
} from '../constants'
import { getPlaygroundProvider, toApiKeyStorageKey } from '../playground'
import { handleStreamError } from '../utils/error'
import { resolveEditorPrompt, useStreamText } from './ai'
import { usePluginContext } from './plugin'

export type GenerationStreamOptions = Omit<
  Parameters<typeof useStreamText>[0],
  'abortSignal' | 'logLevel'
> & {
  /** Text selected in a field, sent as is next to the editor prompt. */
  selection?: string
  viewContent?: Record<string, unknown>
  /** Per-run override of the global `logLevel` option. */
  logLevel?: LogLevel
}

export interface GenerationRun {
  /**
   * Promise that settles when the run ends, with nothing for a run that was
   * aborted, failed, answered with no content, or whose save Kirby refused.
   */
  done: Promise<ConversationMessage[] | undefined>
  abort: () => void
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
  writePartial: (partialOutput: unknown) => void | Promise<void>
  /**
   * Persists the validated final output; skipped when aborted. `false`
   * reports that Kirby refused the save.
   */
  persistFinal: (finalOutput: unknown) => boolean | void | Promise<boolean | void>
}

let hasActiveRun = false

export function ensurePlaygroundApiKey(): boolean {
  if (!__PLAYGROUND__ || window.location.hostname.includes('localhost')) {
    return true
  }

  if (sessionStorage.getItem(toApiKeyStorageKey(getPlaygroundProvider()))) {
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
}: {
  streamOptions: GenerationStreamOptions
  sink: TextGenerationSink
}): GenerationRun | undefined {
  return startGenerationRun(async (signal) => {
    const { resolvedOptions, userMessage } = await resolveStreamOptions(streamOptions)
    const { textStream } = await useStreamText({ ...resolvedOptions, abortSignal: signal })
    let text = ''

    for await (const delta of textStream) {
      if (signal.aborted) return
      text += delta
      await sink.write(delta)
    }

    if (signal.aborted) return
    if (isEmptyOutput(text)) {
      notifyEmptyOutput()
      return
    }
    if ((await sink.persistFinal?.()) === false) return

    return [userMessage, { role: 'assistant', content: text }]
  })
}

export function runStructuredGeneration({
  streamOptions,
  sink,
}: {
  streamOptions: GenerationStreamOptions & {
    output: NonNullable<GenerationStreamOptions['output']>
  }
  sink: StructuredGenerationSink
}): GenerationRun | undefined {
  return startGenerationRun(async (signal) => {
    const { resolvedOptions, userMessage } = await resolveStreamOptions(streamOptions)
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
    if (isEmptyOutput(structuredOutput)) {
      notifyEmptyOutput()
      return
    }

    // The sink may add fields to this object that the schema refuses, and a
    // follow-up repeats what its history holds.
    const answer = JSON.stringify(structuredOutput)
    if ((await sink.persistFinal(structuredOutput)) === false) return

    return [userMessage, { role: 'assistant', content: answer }]
  })
}

function isEmptyOutput(output: unknown): boolean {
  if (output == null) return true
  if (typeof output === 'string') return output.trim() === ''
  if (Array.isArray(output)) return output.every(isEmptyOutput)
  if (typeof output === 'object') return Object.values(output).every(isEmptyOutput)

  return false
}

function notifyEmptyOutput() {
  const panel = usePanel()
  panel.notification.info(panel.t('johannschopplich.copilot.notification.empty'))
}

function startGenerationRun(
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
    document.addEventListener('keydown', handleEscape)

    try {
      const messages = await execute(signal)
      // Kirby's dialog explains a save refused for a lock.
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
      document.removeEventListener('keydown', handleEscape)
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
  const { skillIds, ...editorPrompt } = await resolveEditorPrompt({
    ...streamOptions,
    systemPrompt: [
      systemPrompt || config.systemPrompt || DEFAULT_SYSTEM_PROMPT,
      streamOptions.history?.length && FOLLOW_UP_SYSTEM_PROMPT,
    ]
      .filter(Boolean)
      .join('\n\n'),
  })
  const userMessage: ConversationMessage = {
    role: 'user',
    content: editorPrompt.userPrompt,
    files: streamOptions.files,
    skillIds,
  }

  return {
    resolvedOptions: {
      ...streamOptions,
      ...editorPrompt,
      logLevel: LOG_LEVELS.indexOf(
        logLevel && LOG_LEVELS.includes(logLevel)
          ? logLevel
          : (config.logLevel ?? DEFAULT_LOG_LEVEL),
      ) as LogLevelIndex,
    },
    userMessage,
  }
}
