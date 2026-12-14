import type { Skill } from "../types";
import { ref } from "kirbyuse";
import { createGlobalState } from "./state";

/**
 * Resolves token ids against the configured skills, in token order and
 * deduped. Ids without a match come back separately so the caller can
 * report them.
 */
export function resolveSkillRefs(skills: readonly Skill[], tokenIds: string[]) {
  const seenIds = new Set<string>();
  const resolvedSkills: Skill[] = [];
  const unknownSkillIds: string[] = [];

  for (const id of tokenIds) {
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const skill = skills.find((entry) => entry.id === id);

    if (skill) {
      resolvedSkills.push(skill);
    } else {
      unknownSkillIds.push(id);
    }
  }

  return { resolvedSkills, unknownSkillIds };
}

export function filterSkills(skills: readonly Skill[], query: string) {
  if (!query) return skills;
  const lowercaseQuery = query.toLowerCase();

  return skills.filter(
    (skill) =>
      skill.id.toLowerCase().includes(lowercaseQuery) ||
      skill.label.toLowerCase().includes(lowercaseQuery),
  );
}

export const useSkills = createGlobalState(() => {
  const skills = ref<Skill[]>([]);

  function setConfigSkills(input: Skill[]) {
    const seenIds = new Set<string>();
    const uniqueSkills: Skill[] = [];

    for (const skill of input) {
      if (seenIds.has(skill.id)) continue;
      seenIds.add(skill.id);
      uniqueSkills.push(skill);
    }

    skills.value = uniqueSkills;
  }

  function hasSkill(id: string) {
    return skills.value.some((skill) => skill.id === id);
  }

  return {
    skills,
    setConfigSkills,
    hasSkill,
  };
});
