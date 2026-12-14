import type { Skill } from "../../../src/panel/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  resolveSkillRefs,
  useSkills,
} from "../../../src/panel/composables/skills";

vi.mock("kirbyuse", async () => {
  const { baseKirbyuseMock } = await import("../helpers/mock-kirbyuse");
  return baseKirbyuseMock();
});

function skill(input: Partial<Skill> & Pick<Skill, "id">): Skill {
  return {
    label: `${input.id} label`,
    instructions: `${input.id} instructions`,
    ...input,
  };
}

beforeEach(() => {
  useSkills().setConfigSkills([]);
});

describe("setConfigSkills", () => {
  it("stores valid skills", () => {
    const { setConfigSkills, skills } = useSkills();
    setConfigSkills([skill({ id: "a" }), skill({ id: "b" })]);

    expect(skills.value).toHaveLength(2);
    expect(skills.value[0]).toMatchObject({
      id: "a",
      label: "a label",
      instructions: "a instructions",
    });
  });

  it("dedupes by id, keeping the first occurrence", () => {
    const { setConfigSkills, skills } = useSkills();
    setConfigSkills([
      skill({ id: "x", label: "First" }),
      skill({ id: "x", label: "Second" }),
    ]);

    expect(skills.value).toHaveLength(1);
    expect(skills.value[0]?.label).toBe("First");
  });

  it("replaces the prior set rather than merging", () => {
    const { setConfigSkills, skills } = useSkills();
    setConfigSkills([skill({ id: "a" }), skill({ id: "b" })]);
    setConfigSkills([skill({ id: "c" })]);

    expect(skills.value.map((skill) => skill.id)).toEqual(["c"]);
  });
});

describe("hasSkill", () => {
  it("returns true for a configured id", () => {
    const { setConfigSkills, hasSkill } = useSkills();
    setConfigSkills([skill({ id: "a" })]);

    expect(hasSkill("a")).toBe(true);
  });

  it("returns false for an unknown id", () => {
    const { hasSkill } = useSkills();

    expect(hasSkill("missing")).toBe(false);
  });
});

describe("resolveSkillRefs", () => {
  it("resolves tokens in the order they were passed", () => {
    const { resolvedSkills } = resolveSkillRefs(
      [skill({ id: "a" }), skill({ id: "b" })],
      ["b", "a"],
    );

    expect(resolvedSkills.map((entry) => entry.id)).toEqual(["b", "a"]);
  });

  it("dedupes repeated token ids", () => {
    const { resolvedSkills } = resolveSkillRefs(
      [skill({ id: "a" })],
      ["a", "a"],
    );

    expect(resolvedSkills.map((entry) => entry.id)).toEqual(["a"]);
  });

  it("separates unknown token ids from the resolved skills", () => {
    const { resolvedSkills, unknownSkillIds } = resolveSkillRefs(
      [skill({ id: "known" })],
      ["known", "typo", "typo"],
    );

    expect(resolvedSkills.map((entry) => entry.id)).toEqual(["known"]);
    expect(unknownSkillIds).toEqual(["typo"]);
  });

  it("returns empty resolvedSkills and unknownSkillIds for an empty token list", () => {
    const { resolvedSkills, unknownSkillIds } = resolveSkillRefs(
      [skill({ id: "a" })],
      [],
    );

    expect(resolvedSkills).toEqual([]);
    expect(unknownSkillIds).toEqual([]);
  });
});
