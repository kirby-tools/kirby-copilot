import type { Skill } from '../../../src/panel/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { resolveSkillRefs, useSkills } from '../../../src/panel/composables/skills'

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
