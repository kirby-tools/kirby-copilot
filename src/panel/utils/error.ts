import { usePanel } from 'kirbyuse'
import { loadAIModule } from './ai'

export class CopilotError extends Error {}

export async function handleStreamError(error: Error) {
  const panel = usePanel()
  const { AISDKError } = await loadAIModule()

  if (error instanceof CopilotError || AISDKError.isInstance(error)) {
    let message = error.message

    if (message.includes('levels of nesting exceeds limit')) {
      message =
        "The fields generation exceeds OpenAI's architectural constraints for nested data structures. This is a known limitation of OpenAI's API. Please use Google Gemini or Anthropic Claude instead, which support complex schemas."
    }

    console.error(error)
    panel.notification.error(message)
    return
  }

  console.error(error)
  panel.notification.error(panel.t('johannschopplich.copilot.notification.error'))
}
