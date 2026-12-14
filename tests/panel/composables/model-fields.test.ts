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
    texte: field({ type: "textarea", name: "texte" }),
  });

  expect(
    (await useModelFields().getModelFields()).map((field) => field.name),
  ).toEqual(["texte"]);
});

it("getWritableFields drops a field Kirby disables, which getModelFields keeps", async () => {
  panel.language.code = "it";
  panel.api.get.mockResolvedValue({
    text: field({ type: "textarea", name: "text" }),
    price: field({ type: "number", name: "price", disabled: true }),
  });
  const { getModelFields, getWritableFields } = useModelFields();

  expect((await getModelFields()).map((field) => field.name)).toEqual([
    "text",
    "price",
  ]);
  expect((await getWritableFields()).map((field) => field.name)).toEqual([
    "text",
  ]);
});
