import { expect, it, vi } from "vitest";
import { useModelFields } from "../../../src/panel/composables/model-fields";
import { field } from "../utils";

const panel = {
  api: { get: vi.fn() },
  view: { path: "pages/about" },
  language: { code: "en" },
};

vi.mock("kirbyuse", () => ({
  usePanel: () => panel,
}));

it("getModelFields reads the fields again in another content language", async () => {
  panel.language.code = "de";
  panel.api.get.mockResolvedValue({
    text: field({ type: "textarea", name: "text" }),
  });
  await useModelFields().getModelFields();

  panel.language.code = "fr";
  panel.api.get.mockResolvedValue({
    text: field({ type: "textarea", name: "text", disabled: true }),
  });

  expect(await useModelFields().getModelFields()).toEqual([]);
});
