import type { Skill } from '../../../src/panel/types'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createSkillRefTokenRegex,
  createSkillTriggerRegex,
  extractSkillRefIds,
  resolveSkillRefs,
  stripSkillRefTokens,
  useSkills,
} from '../../../src/panel/composables/skills'

function skill(input: Partial<Skill> & Pick<Skill, 'id'>): Skill {
  return {
    label: `${input.id} label`,
    instructions: `${input.id} instructions`,
    ...input,
  }
}

beforeEach(() => {
  useSkills().setConfigSkills([])
})

describe('setConfigSkills', () => {
  it('stores valid skills', () => {
    const { setConfigSkills, skills } = useSkills()
    setConfigSkills([skill({ id: 'a' }), skill({ id: 'b' })])

    expect(skills.value).toHaveLength(2)
    expect(skills.value[0]).toMatchObject({
      id: 'a',
      label: 'a label',
      instructions: 'a instructions',
    })
  })

  it('dedupes by id, keeping the first occurrence', () => {
    const { setConfigSkills, skills } = useSkills()
    setConfigSkills([skill({ id: 'x', label: 'First' }), skill({ id: 'x', label: 'Second' })])

    expect(skills.value).toHaveLength(1)
    expect(skills.value[0]?.label).toBe('First')
  })

  it('replaces the prior set rather than merging', () => {
    const { setConfigSkills, skills } = useSkills()
    setConfigSkills([skill({ id: 'a' }), skill({ id: 'b' })])
    setConfigSkills([skill({ id: 'c' })])

    expect(skills.value.map((skill) => skill.id)).toEqual(['c'])
  })
})

describe('hasSkill', () => {
  it('returns true for a configured id', () => {
    const { setConfigSkills, hasSkill } = useSkills()
    setConfigSkills([skill({ id: 'a' })])

    expect(hasSkill('a')).toBe(true)
  })

  it('returns false for an unknown id', () => {
    const { hasSkill } = useSkills()

    expect(hasSkill('missing')).toBe(false)
  })
})

describe('resolveSkillRefs', () => {
  it('resolves tokens in the order they were passed', () => {
    const { resolvedSkills } = resolveSkillRefs(
      [skill({ id: 'a' }), skill({ id: 'b' })],
      ['b', 'a'],
    )

    expect(resolvedSkills.map((entry) => entry.id)).toEqual(['b', 'a'])
  })

  it('separates unknown token ids from the resolved skills', () => {
    const { resolvedSkills, unknownSkillIds } = resolveSkillRefs(
      [skill({ id: 'known' })],
      ['known', 'typo', 'typo'],
    )

    expect(resolvedSkills.map((entry) => entry.id)).toEqual(['known'])
    expect(unknownSkillIds).toEqual(['typo'])
  })
})

describe('createSkillRefTokenRegex', () => {
  it('matches slug characters: letters, digits, underscore, hyphen', () => {
    const regex = createSkillRefTokenRegex()
    const matches = Array.from(
      '@skill://brand_voice and @skill://be-brief-v2 and @skill://X9'.matchAll(regex),
      (match) => match[1],
    )

    expect(matches).toEqual(['brand_voice', 'be-brief-v2', 'X9'])
  })

  it('stops matching tonalität at the first non-ASCII letter', () => {
    const ids = Array.from(
      '@skill://tonalität'.matchAll(createSkillRefTokenRegex()),
      (match) => match[1],
    )

    expect(ids).toEqual(['tonalit'])
  })

  it('stops matching foo/bar at the slash', () => {
    const ids = Array.from(
      '@skill://foo/bar'.matchAll(createSkillRefTokenRegex()),
      (match) => match[1],
    )

    // Only the first segment before the slash is captured (consistent with PHP validation).
    expect(ids).toEqual(['foo'])
  })
})

describe('extractSkillRefIds', () => {
  it('returns ids in document order, including duplicates (the caller dedupes)', () => {
    expect(
      extractSkillRefIds(
        '@skill://brand-voice then @skill://be-brief and @skill://brand-voice again',
      ),
    ).toEqual(['brand-voice', 'be-brief', 'brand-voice'])
  })

  it('ignores placeholder and page tokens', () => {
    expect(extractSkillRefIds('{title} @page://about @skill://brand-voice')).toEqual([
      'brand-voice',
    ])
  })

  it('skips a token that directly follows a word character', () => {
    expect(extractSkillRefIds('foo@skill://bar')).toEqual([])
  })
})

describe('createSkillTriggerRegex', () => {
  it.each([
    { position: 'start of input', input: '@skill://foo', expected: 'foo' },
    {
      position: 'after whitespace',
      input: 'hello @skill://foo',
      expected: 'foo',
    },
    {
      position: 'after opening paren',
      input: '(@skill://foo',
      expected: 'foo',
    },
    {
      position: 'after opening bracket',
      input: '[@skill://bar',
      expected: 'bar',
    },
    {
      position: 'after opening brace',
      input: '{@skill://baz',
      expected: 'baz',
    },
    {
      position: 'after an opening quote',
      input: 'schreibe "@skill://foo',
      expected: 'foo',
    },
  ])('matches at $position', ({ input, expected }) => {
    expect(input.match(createSkillTriggerRegex())?.[1]).toBe(expected)
  })

  it('matches an empty query right after the prefix', () => {
    expect('hello @skill://'.match(createSkillTriggerRegex())?.[1]).toBe('')
  })

  it('does not match when embedded in a word', () => {
    expect('foo@skill://bar'.match(createSkillTriggerRegex())).toBeNull()
    expect('x@skill://'.match(createSkillTriggerRegex())).toBeNull()
  })
})

describe('stripSkillRefTokens', () => {
  it('leaves a token that directly follows a word character untouched', () => {
    expect(stripSkillRefTokens('foo@skill://bar baz')).toBe('foo@skill://bar baz')
  })
})
