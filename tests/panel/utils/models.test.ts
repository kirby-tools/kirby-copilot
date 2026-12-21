import { describe, expect, it } from 'vitest'
import { parseProviderPrefix } from '../../../src/panel/utils/models'

describe('parseProviderPrefix', () => {
  it.each([
    ['gpt-5.4-nano', ''],
    ['openai/my/custom-id', 'openai'],
  ])('parses %j to the prefix %j', (modelId, prefix) => {
    expect(parseProviderPrefix(modelId)).toBe(prefix)
  })
})
