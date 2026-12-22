import { usePanel } from "kirbyuse";
import { loadAISDK } from "./ai";

export class CopilotError extends Error {}

export async function handleStreamError(error: Error) {
  const panel = usePanel();
  const { AISDKError } = await loadAISDK();

  // The SDK wraps a failure of the response body, such as the proxy's
  // mid-stream error, in a generic `APICallError`.
  const shownError = error?.cause instanceof CopilotError ? error.cause : error;

  if (shownError instanceof CopilotError || AISDKError.isInstance(shownError)) {
    let message = shownError.message;

    if (message.includes("levels of nesting exceeds limit")) {
      message =
        "The fields generation exceeds OpenAI's architectural constraints for nested data structures. This is a known limitation of OpenAI's API. Please use Google Gemini or Anthropic Claude instead, which support complex schemas.";
    } else if (message.includes("too many states")) {
      message =
        "The fields generation exceeds the schema size Google Gemini can handle. Allow fewer block types in nested blocks fields, or leave some out with the excludedBlocks option.";
    }

    console.error(error);
    panel.notification.error(message);
    return;
  }

  console.error(error);
  panel.notification.error(
    panel.t("johannschopplich.copilot.notification.error"),
  );
}
