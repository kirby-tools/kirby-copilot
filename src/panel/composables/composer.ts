import type { KirbyFieldProps } from 'kirby-types'
import type { Ref } from 'vue'
import type { ActiveField, InsertMode } from '../types'
import type { Session } from './session'
import { usePanel } from 'kirbyuse'
import { ref, shallowRef, watch } from 'vue'
import { useGenerationHistory } from './generation-history'
import { activeSession, endActiveSession } from './session'

export interface ComposerRequest {
  /** Fields on offer, with the names of the field selection among them. */
  fieldSelection?: { fields: KirbyFieldProps[]; names: Ref<string[]> }
  selection?: string
  userPrompt?: string
  activeField?: ActiveField
  /** Field a Copilot field writes into. */
  sinkFieldName?: string
  onFirstPrompt?: (options: { insertMode: InsertMode }) => Session
  /** Session of a run that started elsewhere, for which the composer takes the follow-ups. */
  session?: Session
}

export const composerDraft = { prompt: ref(''), files: ref<File[]>([]) }

export const composerRequest = shallowRef<ComposerRequest>()
export const composerSession = shallowRef<Session>()

let predefinedPrompt = ''

// A session that ends takes its composer along.
watch(
  activeSession,
  (session) => {
    if (composerSession.value && session !== composerSession.value) closeComposer()
  },
  { flush: 'sync' },
)

export function openComposer(request: ComposerRequest) {
  if (activeSession.value !== request.session && !endActiveSession()) return

  const { prompt, files } = composerDraft
  const { userPrompt = '' } = request

  // A predefined prompt the editor left as it was is no draft.
  if (prompt.value === predefinedPrompt) prompt.value = ''

  // The draft survives a dismissal so that a stray click outside the composer
  // costs nothing. A caller's own prompt replaces any draft but the one that
  // began as this very prompt.
  const isDraftOfUserPrompt =
    userPrompt !== '' &&
    userPrompt === predefinedPrompt &&
    (prompt.value !== '' || files.value.length > 0)

  if ((request.session || userPrompt) && !isDraftOfUserPrompt) {
    prompt.value = ''
    files.value = []
  }

  if (!prompt.value) {
    // Attached files alone keep the draft with the prompt it began as.
    if (userPrompt || files.value.length === 0) predefinedPrompt = userPrompt
    prompt.value = userPrompt
  }

  composerSession.value = request.session
  composerRequest.value = request
}

export async function submitComposer({ insertMode = 'replace' }: { insertMode?: InsertMode } = {}) {
  const request = composerRequest.value
  const { prompt, files } = composerDraft

  if (!request || !prompt.value.trim() || composerSession.value?.isRunning.value) return

  if (request.fieldSelection?.names.value.length === 0) {
    const panel = usePanel()
    panel.notification.info(panel.t('johannschopplich.copilot.selectFields'))
    return
  }

  composerSession.value ??= request.onFirstPrompt?.({ insertMode })
  const session = composerSession.value
  if (!session) return

  const submittedPrompt = prompt.value
  const submittedFiles = [...files.value]
  const submittedPredefinedPrompt = predefinedPrompt

  useGenerationHistory().addToHistory(submittedPrompt)
  prompt.value = ''
  files.value = []
  // A follow-up the editor writes from here on is no edit of the predefined prompt.
  predefinedPrompt = ''

  const hasResult = await session.run(submittedPrompt, { files: submittedFiles })

  if (!hasResult && !prompt.value) {
    prompt.value = submittedPrompt
    predefinedPrompt = submittedPredefinedPrompt
  }
}

export function closeComposer() {
  const session = composerSession.value

  composerSession.value = undefined
  composerRequest.value = undefined
  session?.end()
}
