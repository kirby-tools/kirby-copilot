import { usePanel } from 'kirbyuse'
import { loadAIModule } from './ai'

const SCHEMA_LIMIT_ERRORS = [
  ['too many states', 'Google Gemini'],
  ['too much branching', 'Google Gemini'],
  ['compiled grammar is too large', 'Anthropic Claude'],
] as const

export class CopilotError extends Error {}

export async function handleStreamError(error: Error) {
  const panel = usePanel()
  const { AISDKError } = await loadAIModule()

  if (error instanceof CopilotError || AISDKError.isInstance(error)) {
    let message = error.message

    if (message.includes('levels of nesting exceeds limit')) {
      message =
        "The fields generation exceeds OpenAI's architectural constraints for nested data structures. This is a known limitation of OpenAI's API. Please use Google Gemini or Anthropic Claude instead, which support complex schemas."
    } else {
      const provider = SCHEMA_LIMIT_ERRORS.find(([text]) => message.includes(text))?.[1]

      if (provider) {
        message = `The fields are more than ${provider} generates in one run. Pick fewer fields, leave block types out with the excludedBlocks option, or keep fields out with "copilot: false" in their blueprint.`
      }
    }

    console.error(error)
    panel.notification.error(message)
    return
  }

  console.error(error)
  panel.notification.error(panel.t('johannschopplich.copilot.notification.error'))
}
