import {
  createRefTokenRegex,
  extractRefIds,
  REF_TOKEN_BOUNDARY_SOURCE,
} from "./reference-tokens";

// Keep in sync with the id check in `PanelContext::normalizeSkills`.
const SKILL_ID_CHARSET = String.raw`[\w\-]`;

/**
 * Pattern source for `@skill://<query>` ending the slice from block start to
 * caret. The zero-width lookbehind lets callers compute `from = cursor - match[0].length`.
 */
const SKILL_TRIGGER_REGEX_SOURCE = String.raw`${REF_TOKEN_BOUNDARY_SOURCE}@skill:\/\/(${SKILL_ID_CHARSET}*)$`;

export function createSkillRefTokenRegex() {
  return createRefTokenRegex("skill", SKILL_ID_CHARSET);
}

export function createSkillTriggerRegex() {
  return new RegExp(SKILL_TRIGGER_REGEX_SOURCE);
}

export function extractSkillRefIds(text: string) {
  return extractRefIds(text, createSkillRefTokenRegex());
}

/** Removes `@skill://<id>` tokens and their trailing spaces and tabs, so `foo @skill://x bar` reads `foo bar`. */
export function stripSkillRefTokens(text: string): string {
  return text.replace(
    new RegExp(
      String.raw`${REF_TOKEN_BOUNDARY_SOURCE}@skill://${SKILL_ID_CHARSET}+[ \t]*`,
      "g",
    ),
    "",
  );
}
