import { TEMPLATE_PLACEHOLDER_RE } from 'utilful'
import { createPageRefTokenRegex } from '../composables/pages'
import { createSkillRefTokenRegex } from '../composables/skills'

/** A token the prompt editor highlights, as offsets into the text it was found in. */
export interface PromptToken {
  from: number
  to: number
  className: string
}

/** Finds the field placeholders and the page and skill references in a prompt, in order. */
export function findPromptTokens(
  text: string,
  skills: { has: (id: string) => boolean },
): PromptToken[] {
  const tokens: PromptToken[] = []

  function collect(regex: RegExp, className: (match: RegExpMatchArray) => string) {
    for (const match of text.matchAll(regex)) {
      tokens.push({
        from: match.index!,
        to: match.index! + match[0].length,
        className: className(match),
      })
    }
  }

  collect(new RegExp(TEMPLATE_PLACEHOLDER_RE.source, 'g'), () => 'k-copilot-token-placeholder')
  collect(createPageRefTokenRegex(), () => 'k-copilot-token-page-ref')
  collect(createSkillRefTokenRegex(), (match) =>
    skills.has(match[1] ?? '') ? 'k-copilot-token-skill-ref' : 'k-copilot-token-skill-ref-unknown',
  )

  return tokens.sort((a, b) => a.from - b.from)
}
