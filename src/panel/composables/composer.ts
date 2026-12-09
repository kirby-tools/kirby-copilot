import type { KirbyFieldProps } from 'kirby-types'
import type { ActiveField, InsertMode, PromptContext } from '../types'
import type { Session } from './session'
import { createGlobalState } from 'kirbyuse'
import { ref, shallowRef } from 'vue'
import { activeSession, endActiveSession } from './session'

export interface ComposerRequest {
  fields?: KirbyFieldProps[]
  selection?: string
  userPrompt?: string
  activeField?: ActiveField
  /** Field a Copilot field writes into. */
  sinkFieldName?: string
  /**
   * Starts the session of the first prompt. Without a session in return, the
   * composer keeps the prompt for another try.
   */
  onFirstPrompt?: (
    promptContext: PromptContext,
  ) => Session | undefined | Promise<Session | undefined>
  /** Session of a run that started elsewhere, for which the composer takes the follow-ups. */
  session?: Session
}

export const useComposerState = createGlobalState(() => {
  const prompt = ref('')
  // A predefined prompt is no draft of the editor.
  let predefinedPrompt = ''
  const files = ref<File[]>([])
  const selectedFieldNames = ref<string[]>([])
  const insertOption = ref<InsertMode>('replace')

  function reset(initialPrompt = '') {
    predefinePrompt(initialPrompt)
    files.value = []
    resetSelection()
  }

  function predefinePrompt(text: string) {
    predefinedPrompt = text
    prompt.value = text
  }

  function dropUntouchedPredefinedPrompt() {
    if (prompt.value === predefinedPrompt) prompt.value = ''
    predefinedPrompt = ''
  }

  function resetSelection() {
    selectedFieldNames.value = []
    insertOption.value = 'replace'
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
  }
})

export const composerRequest = shallowRef<ComposerRequest>()

export function openComposer(request: ComposerRequest) {
  if (activeSession.value !== request.session && !endActiveSession()) return

  const { reset, resetSelection, dropUntouchedPredefinedPrompt } = useComposerState()

  dropUntouchedPredefinedPrompt()

  // A caller's own prompt outranks the draft, which otherwise survives a
  // dismissal so that a stray click outside the composer costs nothing.
  if (request.session || request.userPrompt) reset(request.userPrompt)
  else resetSelection()

  composerRequest.value = request
}

export function closeComposer() {
  composerRequest.value = undefined
}
