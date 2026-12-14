import { loadPluginModule } from "kirbyuse";
import { usePluginContext } from "../composables/plugin";

/** ProseMirror and the prompt editor built on it, which stay out of the Panel bundle until an editor needs them. */
export type EditorModule = typeof import("../../assets/editor");

export async function loadEditorModule(): Promise<EditorModule> {
  // The plugin context registers the plugin assets.
  await usePluginContext();
  return loadPluginModule<EditorModule>("editor");
}
