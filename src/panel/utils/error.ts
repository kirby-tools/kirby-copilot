import { usePanel } from "kirbyuse";
import { loadAISDK } from "./ai";

export class CopilotError extends Error {}

export async function handleStreamError(error: Error) {
  const panel = usePanel();
  const { AISDKError } = await loadAISDK();

  if (error instanceof CopilotError || AISDKError.isInstance(error)) {
    let message = error.message;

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
