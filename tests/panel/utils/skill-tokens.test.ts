import { describe, expect, it } from 'vitest'
import {
  createSkillRefTokenRegex,
  createSkillTriggerRegex,
  extractSkillRefIds,
  stripSkillRefTokens,
} from '../../../src/panel/utils/skill-tokens'

describe('createSkillRefTokenRegex', () => {
  it('matches slug characters: letters, digits, underscore, hyphen', () => {
    const regex = createSkillRefTokenRegex()
    const matches = Array.from(
      '@skill://brand_voice and @skill://be-brief-v2 and @skill://X9'.matchAll(regex),
      (match) => match[1],
    )

    expect(matches).toEqual(['brand_voice', 'be-brief-v2', 'X9'])
  })

  it('stops matching foo/bar at the slash', () => {
    const ids = Array.from(
      '@skill://foo/bar'.matchAll(createSkillRefTokenRegex()),
      (match) => match[1],
    )

    expect(ids).toEqual(['foo'])
  })
})

describe('extractSkillRefIds', () => {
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
