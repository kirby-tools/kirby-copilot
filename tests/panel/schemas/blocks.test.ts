import { describe, expect, it } from 'vitest'
import { createSchemaContext, generateKirbyBlocksSchema } from '../../../src/panel/schemas/blocks'
import { toReferencedJsonSchema } from '../../../src/panel/schemas/json-schema'
import { field, fieldset, structureField, withFieldsets } from '../utils'

describe('generateKirbyBlocksSchema', () => {
  const basicBlocksConfig = withFieldsets([
    fieldset({
      type: 'text',
      name: 'Text Block',
      fields: {
        content: field({
          type: 'writer',
          label: 'Content',
          name: 'content',
          required: false,
          inline: false,
          counter: false,
        }),
      },
    }),
    fieldset({
      type: 'heading',
      name: 'Heading Block',
      fields: {
        level: field({
          type: 'select',
          label: 'Level',
          name: 'level',
          options: [
            {
              value: 'h1',
              text: 'H1',
              disabled: false,
              icon: null,
              info: null,
            },
            {
              value: 'h2',
              text: 'H2',
              disabled: false,
              icon: null,
              info: null,
            },
            {
              value: 'h3',
              text: 'H3',
              disabled: false,
              icon: null,
              info: null,
            },
          ],
          required: true,
        }),
        text: field({
          type: 'text',
          label: 'Text',
          name: 'text',
          required: true,
        }),
      },
    }),
  ])

  describe('block validation', () => {
    it('rejects a block missing a required field', () => {
      const schema = generateKirbyBlocksSchema(basicBlocksConfig)

      expect(() =>
        schema.parse({
          type: 'heading',
          content: { level: 'h1' }, // Missing the required `text` field.
        }),
      ).toThrow()

      expect(() =>
        schema.parse({
          type: 'heading',
          content: { level: 'h1', text: 'Valid heading' },
        }),
      ).not.toThrow()
    })

    it('rejects a select value outside the options', () => {
      const schema = generateKirbyBlocksSchema(basicBlocksConfig)

      expect(() =>
        schema.parse({
          type: 'heading',
          content: { level: 'h7', text: 'Invalid level' }, // `h7` is not in the options.
        }),
      ).toThrow()

      expect(() =>
        schema.parse({
          type: 'heading',
          content: { level: 'h2', text: 'Valid level' },
        }),
      ).not.toThrow()
    })
  })

  describe('excluded field types', () => {
    const excludedFieldsConfig = withFieldsets([
      fieldset({
        type: 'custom',
        name: 'Custom Block',
        fields: {
          // Excluded fields (should not appear in schema)
          separator: field({
            type: 'line',
            label: 'Separator',
            name: 'separator',
          }),
          info: field({ type: 'info', label: 'Info', name: 'info' }),
          spacing: field({ type: 'gap', label: 'Spacing', name: 'spacing' }),
          title: field({ type: 'headline', label: 'Title', name: 'title' }),
          images: field({ type: 'files', label: 'Images', name: 'images' }),

          // Included fields
          content: field({
            type: 'text',
            label: 'Content',
            name: 'content',
            required: true,
          }),
        },
      }),
    ])

    it('omits line, info, gap, headline, and files fields from block content', () => {
      const schema = generateKirbyBlocksSchema(excludedFieldsConfig)

      expect(() =>
        schema.parse({
          type: 'custom',
          content: { content: 'Valid content' },
        }),
      ).not.toThrow()

      expect(() =>
        schema.parse({
          type: 'custom',
          content: {},
        }),
      ).toThrow()
    })
  })

  describe('unknown field types', () => {
    it('accepts the known fields and rejects a value for an unknown one', () => {
      const config = withFieldsets([
        fieldset({
          type: 'custom',
          name: 'Custom Block',
          fields: {
            title: field({
              type: 'text',
              label: 'Title',
              name: 'title',
              required: true,
            }),
            mywidget: field({
              type: 'mywidget',
              label: 'Widget',
              name: 'mywidget',
            }),
          },
        }),
      ])

      const schema = generateKirbyBlocksSchema(config)

      expect(() =>
        schema.parse({
          type: 'custom',
          content: { title: 'Hello' },
        }),
      ).not.toThrow()

      // The unknown field is not in the schema, so strict mode rejects it.
      expect(() =>
        schema.parse({
          type: 'custom',
          content: { title: 'Hello', mywidget: 'value' },
        }),
      ).toThrow()
    })

    it('rejects a block type whose fields are all unknown', () => {
      const config = withFieldsets([
        fieldset({
          type: 'text',
          name: 'Text Block',
          fields: {
            content: field({
              type: 'writer',
              label: 'Content',
              name: 'content',
            }),
          },
        }),
        fieldset({
          type: 'all-unknown',
          name: 'All Unknown',
          fields: {
            widget: field({
              type: 'mywidget',
              label: 'Widget',
              name: 'widget',
            }),
          },
        }),
      ])

      const schema = generateKirbyBlocksSchema(config)

      expect(() =>
        schema.parse({
          type: 'text',
          content: { content: '<p>Test</p>' },
        }),
      ).not.toThrow()

      // The all-unknown block is excluded from the union.
      expect(() =>
        schema.parse({
          type: 'all-unknown',
          content: {},
        }),
      ).toThrow()
    })
  })

  describe('complex fields', () => {
    const complexBlocksConfig = withFieldsets([
      fieldset({
        type: 'testimonials',
        name: 'Testimonials Block',
        fields: {
          items: field({
            type: 'structure',
            label: 'Testimonials',
            name: 'items',
            fields: {
              name: field({
                type: 'text',
                label: 'Name',
                name: 'name',
                required: true,
              }),
              quote: field({
                type: 'textarea',
                label: 'Quote',
                name: 'quote',
                required: true,
              }),
              rating: field({
                type: 'range',
                label: 'Rating',
                name: 'rating',
                min: 1,
                max: 5,
              }),
            },
          }),
        },
      }),
      fieldset({
        type: 'card',
        name: 'Card Block',
        fields: {
          settings: field({
            type: 'object',
            label: 'Card Settings',
            name: 'settings',
            fields: {
              title: field({
                type: 'text',
                label: 'Title',
                name: 'title',
                required: true,
              }),
              priority: field({
                type: 'number',
                label: 'Priority',
                name: 'priority',
                min: 1,
                max: 10,
              }),
            },
          }),
          tags: field({
            type: 'entries',
            label: 'Tags',
            name: 'tags',
            min: 1,
            max: 5,
            field: field({ type: 'text', name: 'entry', label: 'Entry' }),
          }),
        },
      }),
    ])

    it('accepts structure, object, and entries content', () => {
      const schema = generateKirbyBlocksSchema(complexBlocksConfig)

      expect(() =>
        schema.parse({
          type: 'testimonials',
          content: { items: [{ name: 'John', quote: 'Great!', rating: 5 }] },
        }),
      ).not.toThrow()

      expect(() =>
        schema.parse({
          type: 'card',
          content: {
            settings: { title: 'Card Title', priority: null },
            tags: ['web', 'design'],
          },
        }),
      ).not.toThrow()
    })

    it('rejects structure, object, and entries content that breaks a constraint', () => {
      const schema = generateKirbyBlocksSchema(complexBlocksConfig)

      // Structure item missing a required field.
      expect(() =>
        schema.parse({
          type: 'testimonials',
          content: { items: [{ quote: 'Missing name', rating: 5 }] },
        }),
      ).toThrow()

      // Object missing a required field.
      expect(() =>
        schema.parse({
          type: 'card',
          content: { settings: { priority: 5 }, tags: ['tag'] },
        }),
      ).toThrow()

      // Entries below the minimum.
      expect(() =>
        schema.parse({
          type: 'card',
          content: { settings: { title: 'Card' }, tags: [] },
        }),
      ).toThrow()
    })
  })

  describe('nested blocks field', () => {
    const textBlock = fieldset({
      type: 'text',
      name: 'Text Block',
      fields: {
        content: field({
          type: 'writer',
          label: 'Content',
          name: 'content',
        }),
      },
    })
    const headingBlock = fieldset({
      type: 'heading',
      name: 'Heading Block',
      fields: {
        text: field({
          type: 'text',
          label: 'Text',
          name: 'text',
          required: true,
        }),
      },
    })
    const richTextBlock = (nestedFieldsets = [textBlock, headingBlock]) =>
      fieldset({
        type: 'rich-text',
        name: 'Rich Text Section',
        fields: {
          heading: field({
            type: 'text',
            label: 'Section Heading',
            name: 'heading',
          }),
          content: field({
            type: 'blocks',
            label: 'Content Blocks',
            name: 'content',
            ...withFieldsets(nestedFieldsets),
          }),
        },
      })
    const nestedBlocksConfig = withFieldsets([textBlock, headingBlock, richTextBlock()])

    it('accepts nested blocks from the declared fieldsets', () => {
      const schema = generateKirbyBlocksSchema(nestedBlocksConfig)

      expect(() =>
        schema.parse({
          type: 'rich-text',
          content: {
            heading: '',
            content: [
              {
                type: 'text',
                content: { content: '<p>Hello</p>' },
              },
              {
                type: 'heading',
                content: { text: 'Title' },
              },
            ],
          },
        }),
      ).not.toThrow()
    })

    it('rejects a nested block type outside the declared fieldsets', () => {
      const schema = generateKirbyBlocksSchema(nestedBlocksConfig)

      // `rich-text` is not allowed in the nested blocks fieldsets.
      expect(() =>
        schema.parse({
          type: 'rich-text',
          content: {
            heading: '',
            content: [
              {
                type: 'rich-text',
                content: { heading: 'Nope', content: [] },
              },
            ],
          },
        }),
      ).toThrow()
    })

    it('rejects a nested block missing a required field', () => {
      const schema = generateKirbyBlocksSchema(nestedBlocksConfig)

      // Nested heading block missing the required `text` field.
      expect(() =>
        schema.parse({
          type: 'rich-text',
          content: {
            heading: '',
            content: [
              {
                type: 'heading',
                content: {},
              },
            ],
          },
        }),
      ).toThrow()
    })

    it('leaves out a nested blocks field that carries no fieldsets', () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([
          fieldset({
            type: 'section',
            name: 'Section',
            fields: {
              heading: field({ type: 'text', label: 'Heading', name: 'heading' }),
              content: field({ type: 'blocks', label: 'Content', name: 'content' }),
            },
          }),
        ]),
      )

      expect(() => schema.parse({ type: 'section', content: { heading: 'Hi' } })).not.toThrow()
      expect(() =>
        schema.parse({ type: 'section', content: { heading: 'Hi', content: [] } }),
      ).toThrow()
    })

    it('validates the blocks of a blocks field two levels deep', () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([textBlock, richTextBlock([textBlock, richTextBlock()])]),
      )
      const section = (content: unknown[]) => ({
        type: 'rich-text',
        content: { heading: '', content },
      })
      const text = { type: 'text', content: { content: '<p>Hi</p>' } }

      expect(() => schema.parse(section([section([text])]))).not.toThrow()
      expect(() => schema.parse(section([section([{ type: 'anything' }])]))).toThrow()
    })

    it('describes a block type once in the JSON schema, however many blocks fields allow it', async () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([textBlock, headingBlock, richTextBlock([textBlock, richTextBlock()])]),
      )
      const jsonSchema = JSON.stringify(await toReferencedJsonSchema(schema).jsonSchema)

      expect(jsonSchema.split('Kirby block: Heading Block').length - 1).toBe(1)
    })

    it('keeps a block type that a nested blocks field redefines apart from the original', () => {
      const shortHeadingBlock = fieldset({
        type: 'heading',
        name: 'Heading Block',
        fields: {
          text: field({ type: 'text', label: 'Text', name: 'text', maxlength: 5 }),
        },
      })
      const schema = generateKirbyBlocksSchema(
        withFieldsets([headingBlock, richTextBlock([shortHeadingBlock])]),
      )
      const heading = { type: 'heading', content: { text: 'Too long' } }

      expect(() => schema.parse(heading)).not.toThrow()
      expect(() =>
        schema.parse({ type: 'rich-text', content: { heading: '', content: [heading] } }),
      ).toThrow()
    })
  })

  describe('fieldsets of the field', () => {
    const noteBlock = fieldset({
      type: 'note',
      name: 'Note',
      tabs: {
        content: { fields: { text: field({ type: 'text', label: 'Text', name: 'text' }) } },
        settings: {
          fields: { tone: field({ type: 'text', label: 'Tone', name: 'tone', required: true }) },
        },
      },
    })
    const headingBlock = fieldset({
      type: 'heading',
      name: 'Heading',
      fields: { text: field({ type: 'text', label: 'Text', name: 'text' }) },
    })
    const sectionBlock = fieldset({
      type: 'section',
      name: 'Section',
      fields: {
        content: field({
          type: 'blocks',
          label: 'Content',
          name: 'content',
          ...withFieldsets([noteBlock, headingBlock]),
        }),
      },
    })

    it('takes the fields of every tab of a block type', () => {
      const schema = generateKirbyBlocksSchema(withFieldsets([noteBlock]))

      expect(() =>
        schema.parse({ type: 'note', content: { text: 'Hi', tone: 'calm' } }),
      ).not.toThrow()
      // Missing the required `tone` field of the `settings` tab.
      expect(() => schema.parse({ type: 'note', content: { text: 'Hi' } })).toThrow()
    })

    it('leaves out a block type Kirby disables', () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([noteBlock, { ...headingBlock, disabled: true }]),
      )

      expect(() =>
        schema.parse({ type: 'note', content: { text: 'Hi', tone: 'calm' } }),
      ).not.toThrow()
      expect(() => schema.parse({ type: 'heading', content: { text: 'Hi' } })).toThrow()
    })

    it('leaves out a field Kirby disables in a block type', () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([
          fieldset({
            type: 'note',
            name: 'Note',
            fields: {
              text: field({ type: 'text', label: 'Text', name: 'text' }),
              anchor: field({ type: 'text', label: 'Anchor', name: 'anchor', disabled: true }),
            },
          }),
        ]),
      )

      expect(() =>
        schema.parse({ type: 'note', content: { text: 'Hi', anchor: 'intro' } }),
      ).toThrow()
    })

    it('leaves out a field with copilot: false, in a structure too', () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([
          fieldset({
            type: 'note',
            name: 'Note',
            fields: {
              text: field({ type: 'text', label: 'Text', name: 'text' }),
              tone: field({ type: 'text', label: 'Tone', name: 'tone', copilot: false }),
              links: structureField('links', {
                url: field({ type: 'url', label: 'URL', name: 'url' }),
                style: field({ type: 'text', label: 'Style', name: 'style', copilot: false }),
              }),
            },
          }),
        ]),
      )
      const links = [{ url: 'https://example.com' }]

      expect(() => schema.parse({ type: 'note', content: { text: 'Hi', links } })).not.toThrow()
    })

    it('leaves out a block type with copilot: false', () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([noteBlock, { ...headingBlock, copilot: false }]),
      )

      expect(() => schema.parse({ type: 'heading', content: { text: 'Hi' } })).toThrow()
    })

    it('leaves out a field and a block type with copilot.generate: false, and keeps those with copilot.agents: false', () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([
          fieldset({
            type: 'note',
            name: 'Note',
            copilot: { agents: false },
            fields: {
              text: field({ type: 'text', label: 'Text', name: 'text' }),
              tone: field({
                type: 'text',
                label: 'Tone',
                name: 'tone',
                copilot: { generate: false },
              }),
              style: field({
                type: 'text',
                label: 'Style',
                name: 'style',
                copilot: { agents: false },
              }),
            },
          }),
          { ...headingBlock, copilot: { generate: false } },
        ]),
      )

      expect(() =>
        schema.parse({ type: 'note', content: { text: 'Hi', style: 'bold' } }),
      ).not.toThrow()
      expect(() =>
        schema.parse({ type: 'note', content: { text: 'Hi', style: 'bold', tone: 'calm' } }),
      ).toThrow()
      expect(() => schema.parse({ type: 'heading', content: { text: 'Hi' } })).toThrow()
    })

    it('leaves out an excluded block type, in a nested blocks field too', () => {
      const schema = generateKirbyBlocksSchema(
        withFieldsets([noteBlock, headingBlock, sectionBlock]),
        createSchemaContext({ excludedBlocks: ['heading'] }),
      )
      const note = { type: 'note', content: { text: 'Hi', tone: 'calm' } }
      const heading = { type: 'heading', content: { text: 'Hi' } }

      expect(() => schema.parse({ type: 'section', content: { content: [note] } })).not.toThrow()
      expect(() => schema.parse(heading)).toThrow()
      expect(() => schema.parse({ type: 'section', content: { content: [heading] } })).toThrow()
    })
  })
})
