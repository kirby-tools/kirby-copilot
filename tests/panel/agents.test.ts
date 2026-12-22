import type { Panel } from "kirby-types";
import { describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { keepAgentWrites, whenAgentsEnabled } from "../../src/panel/agents";
import { usePluginContext } from "../../src/panel/composables/plugin";

vi.mock("kirbyuse", async () => {
  const { baseKirbyuseMock } = await import("./helpers/mock-kirbyuse");
  return baseKirbyuseMock();
});

vi.mock("../../src/panel/composables/plugin", () => ({
  usePluginContext: vi.fn(),
}));

const VIEW_LOADED_AT = 1000;

describe("keepAgentWrites", () => {
  it("saves only the fields the editor changed since the view loaded", async () => {
    const { panel, requests } = createPanel({ writtenAt: null });

    await panel.content.update({ text: "Edited" });

    expect(requests).toEqual([{ method: "save", values: { text: "Edited" } }]);
  });

  it("saves a field the editor changes back to its loaded value", async () => {
    const { panel, requests } = createPanel({ writtenAt: null });

    await panel.content.update({ text: "Edited" });
    await panel.content.update({ text: "Draft" });

    expect(requests.at(-1)).toEqual({
      method: "save",
      values: { text: "Draft" },
    });
  });

  it("saves what the editor changes in a field while a save of it runs", async () => {
    const { panel, requests, server } = createPanel({ writtenAt: null });
    // Kirby's blocks field changes its value in place.
    const blocks = [{ content: { text: "First" } }];
    let finishSave!: () => void;
    server.runningSave = new Promise<void>((resolve) => {
      finishSave = resolve;
    });

    const firstSave = panel.content.update({ blocks });
    blocks[0]!.content.text = "First and second";
    finishSave();
    await firstSave;
    await panel.content.update();

    expect(requests.at(-1)).toEqual({
      method: "save",
      values: { blocks: [{ content: { text: "First and second" } }] },
    });
  });

  it("saves a field the editor changes back to its loaded value after a save of it failed", async () => {
    const { panel, requests, server } = createPanel({ writtenAt: null });

    server.runningSave = Promise.reject(new Error("The request was aborted"));
    await expect(panel.content.update({ text: "Edited" })).rejects.toThrow();
    server.runningSave = undefined;
    await panel.content.update({ text: "Draft" });

    expect(requests.at(-1)).toEqual({
      method: "save",
      values: { text: "Draft" },
    });
  });

  it("saves only the fields the editor changed since the view reloaded", async () => {
    const { panel, requests, server } = createPanel({ writtenAt: null });

    server.changes.title = "Agent";
    await panel.view.reload();
    await panel.content.update({ text: "Edited" });

    expect(requests).toEqual([{ method: "save", values: { text: "Edited" } }]);
  });

  it("reloads the view instead of publishing after an agent wrote since it loaded", async () => {
    const { panel, requests } = createPanel({ writtenAt: VIEW_LOADED_AT + 1 });

    await expect(panel.content.publish()).rejects.toThrow(
      "johannschopplich.copilot.agents.reloaded.instead",
    );

    expect(requests.map(({ method }) => method)).toEqual(["save"]);
    expect(panel.view.timestamp).toBeGreaterThan(VIEW_LOADED_AT);
  });

  it("reloads Kirby's preview view instead of publishing after an agent wrote since it loaded", async () => {
    const { panel, requests } = createPanel({
      writtenAt: VIEW_LOADED_AT + 1,
      viewPath: "pages/notes/preview/changes",
    });

    await expect(panel.content.publish()).rejects.toThrow(
      "johannschopplich.copilot.agents.reloaded.instead",
    );

    expect(requests.map(({ method }) => method)).toEqual(["save"]);
  });
});

describe("whenAgentsEnabled", () => {
  it("waits for a logged-in user before asking for the plugin context", async () => {
    vi.mocked(usePluginContext)
      .mockReset()
      .mockResolvedValue({ config: { agents: true } } as any);
    const panel = reactive({
      user: { id: null },
      view: { timestamp: 1 },
    }) as unknown as Panel;
    const guard = vi.fn();

    whenAgentsEnabled(panel, guard);
    await flushPromises();
    expect(usePluginContext).not.toHaveBeenCalled();

    panel.user.id = "editor";
    panel.view.timestamp = 2;
    await flushPromises();
    panel.view.timestamp = 3;
    await flushPromises();

    expect(usePluginContext).toHaveBeenCalledTimes(1);
    expect(guard).toHaveBeenCalledTimes(1);
  });

  it("asks again on the next view load after the plugin context fails", async () => {
    vi.mocked(usePluginContext)
      .mockReset()
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValue({ config: { agents: true } } as any);
    const panel = reactive({
      user: { id: "editor" },
      view: { timestamp: 1 },
    }) as unknown as Panel;
    const guard = vi.fn();

    whenAgentsEnabled(panel, guard);
    await flushPromises();
    panel.view.timestamp = 2;
    await flushPromises();

    expect(usePluginContext).toHaveBeenCalledTimes(2);
    expect(guard).toHaveBeenCalledTimes(1);
  });

  it("never calls guard while the plugin context says agents are off", async () => {
    vi.mocked(usePluginContext)
      .mockReset()
      .mockResolvedValue({ config: { agents: false } } as any);
    const panel = reactive({
      user: { id: "editor" },
      view: { timestamp: 1 },
    }) as unknown as Panel;
    const guard = vi.fn();

    whenAgentsEnabled(panel, guard);
    await flushPromises();
    panel.view.timestamp = 2;
    await flushPromises();

    expect(usePluginContext).toHaveBeenCalledTimes(1);
    expect(guard).not.toHaveBeenCalled();
  });
});

async function flushPromises() {
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve));
}

function createPanel({
  writtenAt,
  viewPath = "pages/notes",
}: {
  writtenAt: number | null;
  viewPath?: string;
}) {
  const requests: { method: string; values: Record<string, unknown> }[] = [];
  const server = {
    latest: { title: "Hello", text: "" },
    changes: { title: "Hello", text: "Draft" },
    runningSave: undefined as Promise<void> | undefined,
  };
  const loadVersions = () => ({
    latest: { ...server.latest },
    changes: { ...server.changes },
  });

  const panel = reactive({
    api: {
      async get(_: string, { model }: { model: string }) {
        if (model !== "/pages/notes") throw new Error("Not found");
        return { writtenAt };
      },
    },
    view: {
      path: viewPath,
      timestamp: VIEW_LOADED_AT,
      props: { api: "/pages/notes", versions: loadVersions() },
      async reload() {
        panel.view.props = { api: "/pages/notes", versions: loadVersions() };
        panel.view.timestamp = VIEW_LOADED_AT + 2;
      },
    },
    language: { code: null },
    dialog: { close() {} },
    t: (key: string) => key,
    // Mirrors how Kirby's `panel.content` routes every action through `request`.
    content: {
      isCurrent: () => true,
      cancelSaving() {},
      async request(method: string, values: Record<string, unknown>) {
        // Kirby serializes the values when it sends them.
        requests.push({ method, values: JSON.parse(JSON.stringify(values)) });
        if (method === "save") await server.runningSave;
      },
      async update(values = {}) {
        const { versions } = panel.view.props;
        versions.changes = { ...versions.changes, ...values };
        await this.request("save", versions.changes);
        return true;
      },
      async publish(values = {}) {
        await this.request("publish", {
          ...panel.view.props.versions.changes,
          ...values,
        });
      },
      async discard() {
        await this.request("discard", {});
      },
    },
  }) as unknown as Panel;

  keepAgentWrites(panel);

  return { panel, requests, server };
}
