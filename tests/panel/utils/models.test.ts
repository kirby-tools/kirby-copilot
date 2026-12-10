import { describe, expect, it } from 'vitest'
import { parseGatewayPrefix } from '../../../src/panel/utils/models'

describe('parseGatewayPrefix', () => {
  it.each([
    ['gpt-5.4-nano', ''],
    ['openai/gpt-5.4', 'openai'],
    ['/weird', ''],
    ['openai/my/custom-id', 'openai'],
  ])('parses %j to the prefix %j', (modelId, prefix) => {
    expect(parseGatewayPrefix(modelId)).toBe(prefix)
  })
})
