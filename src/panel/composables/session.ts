import type { Output as OutputNamespace } from 'ai'
import type { ConversationMessage } from './ai'
import type { GenerationRun, GenerationStreamOptions } from './generation-run'
import { usePanel } from 'kirbyuse'
import { computed, ref, shallowRef, watch } from 'vue'
import { RETRY_USER_PROMPT } from '../constants'
import { handleStreamError } from '../utils/error'
import { notifyRunInProgress, runStructuredGeneration, runTextGeneration } from './generation-run'

export interface SessionSink {
  /**
   * Shows a result in the sink, or what the sink held before the session for
   * `undefined`. A final result is saved; `false` reports that Kirby refused
   * the save.
   */
  render: (
    result: unknown,
    options: { isFinal: boolean },
  ) => boolean | void | Promise<boolean | void>
  /** Folds a run's output into the result it revises, for a run that answers only what it changes. */
  merge?: (revisedResult: unknown, output: unknown) => unknown
  /**
   * Watches the sink for changes an editor makes by hand and calls `end` once
   * they leave the session nothing to revise. Returns the function that stops
   * the watching.
   */
  watchManualEdits?: (end: () => void) => () => void
}

export interface SessionOptions {
  sink: SessionSink
  streamOptions?: Omit<
    GenerationStreamOptions,
    'userPrompt' | 'files' | 'history' | 'output' | 'outputSchema' | 'viewContent'
  >
  /** Blueprint-locked prompt, for which the composer offers no follow-up. */
  isPromptLocked?: boolean
  /** Builds what only the run about to start can know. `false` calls the run off. */
  prepareRun?: () => PreparedRun | false | Promise<PreparedRun | false>
}

export interface PreparedRun {
  output?: OutputNamespace.Output
  viewContent?: Record<string, unknown>
}

export interface SessionResult {
  /** The editor prompt that led to the result. */
  prompt: string
  isRetry: boolean
}

export type Session = ReturnType<typeof createSession>

export const activeSession = shallowRef<Session>()

export function startSession(options: SessionOptions) {
  activeSession.value?.end()
  const session = createSession(options)
  activeSession.value = session
  return session
}

export function endActiveSession() {
  if (activeSession.value?.isRunning.value) {
    notifyRunInProgress()
    return false
  }

  activeSession.value?.end()
  return true
}

function createSession({
  sink,
  streamOptions = {},
  isPromptLocked = false,
  prepareRun,
}: SessionOptions) {
  const panel = usePanel()

  /** Per result: what the sink shows for it, the result it revises, and the messages of its run. */
  const entries: { value: unknown; revisedIndex: number; messages: ConversationMessage[] }[] = []
  const results = shallowRef<SessionResult[]>([])
  /** Result on screen, `-1` for what the sink held before the session. */
  const index = ref(-1)
  const pendingResult = shallowRef<SessionResult>()
  const isRunning = computed(() => pendingResult.value !== undefined)

  let activeRun: GenerationRun | undefined
  let isAbortRequested = false
  let isEnded = false

  // Another view or content language shows other content than the results hold.
  const stopWatchingView = watch([() => panel.view.path, () => panel.language.code], () => end())
  const stopWatchingEdits = sink.watchManualEdits?.(end)
  panel.events.on('content.publish', end)
  panel.events.on('content.discard', end)

  /**
   * Runs an editor prompt: the first of the session, or a follow-up that
   * revises the result on screen. Resolves with whether the run left a result.
   */
  async function run(
    prompt: string,
    { files, isRetry = false }: { files?: File[]; isRetry?: boolean } = {},
  ) {
    if (isRunning.value || isEnded || !prompt.trim()) return false

    pendingResult.value = { prompt, isRetry }
    isAbortRequested = false

    try {
      const preparedRun = await prepareRun?.()
      // An editor can stop the run before there is one to abort.
      if (preparedRun === false || isEnded || isAbortRequested) return false

      const revisedIndex = index.value
      const revisedResult = entries[revisedIndex]?.value
      const history = collectHistory(revisedIndex)
      const runStreamOptions = {
        ...streamOptions,
        userPrompt: prompt,
        files,
        history,
        // The first prompt of the history already carries the selection and the view content.
        selection: history.length > 0 ? undefined : streamOptions.selection,
        viewContent: history.length > 0 ? undefined : preparedRun?.viewContent,
      }
      const toResult = (output: unknown) =>
        sink.merge ? sink.merge(revisedResult, output) : output

      let savedResult: unknown
      let hasShown = false
      const show = (result: unknown, isFinal: boolean) => {
        hasShown = true
        return sink.render(result, { isFinal })
      }
      const save = async (result: unknown) => {
        savedResult = result
        const isSaved = await show(result, true)
        // A lock or a newer save took the content over.
        if (isSaved === false) end()
        return isSaved
      }

      if (preparedRun?.output) {
        activeRun = runStructuredGeneration({
          streamOptions: { ...runStreamOptions, output: preparedRun.output },
          sink: {
            writePartial: async (partialOutput) => {
              if (partialOutput != null) await show(toResult(partialOutput), false)
            },
            persistFinal: (structuredOutput) => save(toResult(structuredOutput)),
          },
        })
      } else {
        let text = ''

        activeRun = runTextGeneration({
          streamOptions: runStreamOptions,
          sink: {
            write: async (delta) => {
              text += delta
              await show(text, false)
            },
            persistFinal: () => save(text),
          },
        })
      }

      const messages = await activeRun?.done
      activeRun = undefined

      // An ended session leaves the sink alone.
      if (isEnded) return false

      if (!messages) {
        // Aborted or failed: back to the result that was on screen.
        if (hasShown) await sink.render(revisedResult, { isFinal: true })
        return false
      }

      entries.push({ value: savedResult, revisedIndex, messages })
      results.value = [...results.value, { prompt, isRetry }]
      index.value = entries.length - 1

      return true
    } catch (error) {
      // A run reports its own failure; this one comes from `prepareRun` or the sink.
      await handleStreamError(error as Error)
      return false
    } finally {
      pendingResult.value = undefined
    }
  }

  async function step(nextIndex: number) {
    if (isRunning.value || isEnded) return

    const clampedIndex = Math.max(-1, Math.min(nextIndex, entries.length - 1))
    if (clampedIndex === index.value) return

    index.value = clampedIndex
    await sink.render(entries[clampedIndex]?.value, { isFinal: true })
  }

  function end() {
    if (isEnded) return

    isEnded = true
    activeRun?.abort()
    stopWatchingView()
    stopWatchingEdits?.()
    panel.events.off('content.publish', end)
    panel.events.off('content.discard', end)

    // Only the active session is still open.
    activeSession.value = undefined
  }

  function collectHistory(resultIndex: number) {
    const history: ConversationMessage[] = []

    for (let i = resultIndex; i >= 0; i = entries[i]!.revisedIndex) {
      history.unshift(...entries[i]!.messages)
    }

    return history
  }

  return {
    isPromptLocked,
    results,
    index,
    pendingResult,
    isRunning,
    run,
    // The original on screen leaves a retry no task to try again.
    retry: async () => index.value >= 0 && run(RETRY_USER_PROMPT, { isRetry: true }),
    step,
    abort() {
      isAbortRequested = true
      activeRun?.abort()
    },
    end,
    async discard() {
      await step(-1)
      end()
    },
  }
}
