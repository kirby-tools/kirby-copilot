import { loadPluginModule } from 'kirbyuse'
import { usePluginContext } from '../composables/plugin'

/** The AI SDK and the zod schema builders, which stay out of the Panel bundle until a run needs them. */
export type AIModule = typeof import('../../assets/ai')

let aiModule: AIModule | undefined

export async function loadAIModule(): Promise<AIModule> {
  // A third-party consumer can reach the SDK before any Copilot UI has
  // rendered, so the plugin assets are registered here first.
  await usePluginContext()
  aiModule ??= withTelemetryDisabled(await loadPluginModule<AIModule>('ai'))
  return aiModule
}

/**
 * Hands out a `streamText` that always runs with telemetry off.
 *
 * The Panel has nowhere to send telemetry, and enabling it makes `streamText`
 * derive a promise from the run's usage for its tracing channel. In a browser
 * the SDK returns without ever attaching a handler to that promise, so a failed
 * run leaves an unhandled rejection behind, which Kirby turns into a modal
 * error dialog. With `isEnabled` false the SDK builds an empty telemetry
 * dispatcher and skips the derived promise entirely.
 *
 * The guard belongs here rather than at each call site because `loadAIModule` is
 * the only way into the SDK.
 */
function withTelemetryDisabled(loadedModule: AIModule): AIModule {
  return {
    ...loadedModule,
    // An explicit `telemetry` outranks a caller's `experimental_telemetry`,
    // which the SDK only reads as a default for it.
    streamText: ((options: Parameters<AIModule['streamText']>[0]) =>
      loadedModule.streamText({
        ...options,
        telemetry: { isEnabled: false },
      })) as AIModule['streamText'],
  }
}
