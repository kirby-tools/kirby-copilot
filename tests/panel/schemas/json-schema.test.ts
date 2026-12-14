import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { toReferencedJsonSchema } from '../../../src/panel/schemas/json-schema'

describe('toReferencedJsonSchema', () => {
  const heading = z.object({ type: z.literal('heading'), text: z.string() }).strict()
  const schema = z.object({ intro: z.array(heading), outro: z.array(heading) }).strict()

  it('keeps a recurring part once in $defs and references it there', async () => {
    const jsonSchema = (await toReferencedJsonSchema(schema).jsonSchema) as Record<string, any>
    const ref = { $ref: expect.stringMatching(/^#\/\$defs\//) }

    expect(Object.keys(jsonSchema.$defs)).toHaveLength(1)
    expect(jsonSchema).toMatchObject({
      properties: { intro: { items: ref }, outro: { items: ref } },
    })
    expect(jsonSchema).not.toHaveProperty('definitions')
  })

  it('validates with the schema it converts', async () => {
    const { validate } = toReferencedJsonSchema(schema)

    expect(await validate!({ intro: [{ type: 'heading', text: 'Hi' }], outro: [] })).toMatchObject({
      success: true,
    })
    expect(await validate!({ intro: [{ type: 'text' }], outro: [] })).toMatchObject({
      success: false,
    })
  })
})
