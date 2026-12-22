import { describe, expect, it, vi } from 'vitest'
import {
  createContentContext,
  createReferencePageContent,
  createViewContent,
} from '../../../src/panel/utils/content'
import {
  blocksField,
  field,
  fieldset,
  layoutField,
  objectField,
  structureField,
  withFieldsets,
} from '../utils'

const mockCurrentContent = { value: {} as Record<string, unknown> }
const mockView = { title: '' }

vi.mock('kirbyuse', () => ({
  usePanel: () => ({ view: mockView }),
  useContent: () => ({ currentContent: mockCurrentContent }),
}))

function block(overrides: Record<string, unknown>) {
  return {
    id: 'block-id',
    type: 'text',
    isHidden: false,
    content: {},
    ...overrides,
  }
}

describe('createReferencePageContent', () => {
  it('includes the title as the first entry', () => {
    const result = createReferencePageContent({
      title: 'Hello',
      content: { body: 'world' },
    })
    expect(Object.keys(result)[0]).toBe('title')
    expect(result.title).toBe('Hello')
  })

  it.each([
    { label: 'null', value: null },
    { label: 'empty string', value: '' },
  ])('drops fields whose value is $label', ({ value }) => {
    const result = createReferencePageContent({
      title: 'T',
      content: { body: 'keep', headline: value, tagline: 'also keep' },
    })
    expect(result).toEqual({ title: 'T', body: 'keep', tagline: 'also keep' })
  })

  it('keeps primitive values verbatim', () => {
    const result = createReferencePageContent({
      title: 'T',
      content: { count: 3, flag: false, body: 'hi' },
    })
    expect(result).toEqual({ title: 'T', count: 3, flag: false, body: 'hi' })
  })

  it('strips id and isHidden from KirbyBlock arrays', () => {
    const result = createReferencePageContent({
      title: 'T',
      content: {
        blocks: [
          block({ type: 'text', content: { text: 'A' } }),
          block({ type: 'heading', content: { text: 'B' } }),
        ],
      },
    })
    expect(result.blocks).toEqual([
      { type: 'text', content: { text: 'A' } },
      { type: 'heading', content: { text: 'B' } },
    ])
  })

  it('leaves non-block arrays untouched', () => {
    const result = createReferencePageContent({
      title: 'T',
      content: { tags: ['a', 'b'] },
    })
    expect(result.tags).toEqual(['a', 'b'])
  })
})

describe('createContentContext', () => {
  it('takes the title from currentContent over panel.view.title', () => {
    mockCurrentContent.value = { body: 'hello', title: 'My Page' }
    mockView.title = 'My Page | Preview'

    const result = createContentContext()
    expect(result).toEqual({ body: 'hello', title: 'My Page' })
  })

  it.each([['an empty', { body: 'hello', title: '' }]])(
    'falls back to panel.view.title when currentContent has %s title',
    (_, content) => {
      mockCurrentContent.value = content
      mockView.title = 'photo.jpg'

      const result = createContentContext()
      expect(result).toEqual({ body: 'hello', title: 'photo.jpg' })
    },
  )

  it('stringifies plain objects and non-block arrays as JSON with 2-space indent', () => {
    mockCurrentContent.value = {
      meta: { author: 'jane' },
      tags: ['a', 'b'],
    }
    mockView.title = 'T'

    const result = createContentContext()
    expect(result.meta).toBe(JSON.stringify({ author: 'jane' }, undefined, 2))
    expect(result.tags).toBe(JSON.stringify(['a', 'b'], undefined, 2))
  })

  it('strips id and isHidden from KirbyBlock arrays in the JSON', () => {
    mockCurrentContent.value = {
      blocks: [
        block({ type: 'text', content: { text: 'A' } }),
        block({ type: 'heading', content: { text: 'B' } }),
      ],
    }
    mockView.title = 'T'

    const result = createContentContext()
    const parsedBlocks = JSON.parse(result.blocks!)
    expect(parsedBlocks).toEqual([
      { type: 'text', content: { text: 'A' } },
      { type: 'heading', content: { text: 'B' } },
    ])
  })
})

describe('createViewContent', () => {
  it('leads with the title and keeps the fields that hold a value', () => {
    const fields = [
      field({ name: 'intro', type: 'text' }),
      field({ name: 'text', type: 'textarea' }),
      field({ name: 'tags', type: 'tags' }),
      field({ name: 'featured', type: 'toggle' }),
      field({ name: 'rating', type: 'number' }),
    ]

    expect(
      createViewContent(fields, {
        title: 'Kyoto',
        uuid: 'kyoto-uuid',
        intro: 'A kiosk.',
        text: '',
        tags: [],
        featured: false,
        rating: 0,
      }),
    ).toEqual({ title: 'Kyoto', intro: 'A kiosk.', featured: false, rating: 0 })
  })

  it('reads a stored block of a block type with copilot.generate: false without its withheld fields', () => {
    const body = field({
      type: 'blocks',
      name: 'body',
      ...withFieldsets([
        fieldset({
          type: 'card',
          name: 'Card',
          copilot: { generate: false },
          fields: {
            text: field({ name: 'text', type: 'text' }),
            color: field({ name: 'color', type: 'select', copilot: { generate: false } }),
            icon: field({ name: 'icon', type: 'select' }),
          },
        } as Parameters<typeof fieldset>[0]),
      ]),
    })

    expect(
      createViewContent([body], {
        body: [
          block({
            type: 'card',
            content: { text: 'Fast', color: 'primary', icon: '', stale: 'x' },
          }),
          block({ type: 'gone', content: { text: 'Kept as stored' } }),
        ],
      }),
    ).toEqual({
      body: [
        { type: 'card', content: { text: 'Fast' } },
        { type: 'gone', content: { text: 'Kept as stored' } },
      ],
    })
  })

  it('reads a field of a plugin type that Kirby maps to a nesting type without its definitions', () => {
    const fields = [
      field({ name: 'grid', type: 'structure' }),
      field({ name: 'meta', type: 'object' }),
      field({ name: 'body', type: 'blocks' }),
      field({ name: 'sections', type: 'layout' }),
    ]
    const text = block({ content: { text: 'Hi' } })

    expect(
      createViewContent(fields, {
        grid: [{ cell: 'A1' }],
        meta: { tone: 'warm' },
        body: [text],
        sections: [
          { id: 'row', attrs: [], columns: [{ id: 'column', width: '1/1', blocks: [text] }] },
        ],
      }),
    ).toEqual({
      grid: [{ cell: 'A1' }],
      meta: { tone: 'warm' },
      body: [{ type: 'text', content: { text: 'Hi' } }],
      sections: [
        { columns: [{ width: '1/1', blocks: [{ type: 'text', content: { text: 'Hi' } }] }] },
      ],
    })
  })

  it('keeps isHidden: true on a hidden block', () => {
    const body = blocksField('body', { text: { text: field({ name: 'text', type: 'text' }) } })

    expect(
      createViewContent([body], {
        body: [
          block({ content: { text: 'Shown' } }),
          block({ content: { text: 'Draft' }, isHidden: true }),
        ],
      }),
    ).toEqual({
      body: [
        { type: 'text', content: { text: 'Shown' } },
        { type: 'text', content: { text: 'Draft' }, isHidden: true },
      ],
    })
  })

  it('reads layout rows by their settings, column widths, and blocks', () => {
    const sections = layoutField(
      'sections',
      { heading: { text: field({ name: 'text', type: 'writer' }) } },
      {
        settings: {
          anchor: field({ name: 'anchor', type: 'text' }),
          background: field({ name: 'background', type: 'select', copilot: { generate: false } }),
        },
      },
    )

    expect(
      createViewContent([sections], {
        sections: [
          {
            id: 'row-1',
            attrs: { anchor: 'intro', background: 'night' },
            columns: [
              {
                id: 'col-1',
                width: '1/2',
                blocks: [block({ type: 'heading', content: { text: 'Hello' } })],
              },
              { id: 'col-2', width: '1/2', blocks: [] },
            ],
          },
          { id: 'row-2', attrs: [], columns: [{ id: 'col-3', width: '1/1', blocks: [] }] },
        ],
      }),
    ).toEqual({
      sections: [
        {
          attrs: { anchor: 'intro' },
          columns: [
            { width: '1/2', blocks: [{ type: 'heading', content: { text: 'Hello' } }] },
            { width: '1/2' },
          ],
        },
        { columns: [{ width: '1/1' }] },
      ],
    })
  })

  it('reads structure rows, objects, and nested blocks without their empty or withheld fields', () => {
    const fields = [
      structureField('faq', {
        question: field({ name: 'question', type: 'text' }),
        style: field({ name: 'style', type: 'select', copilot: false }),
      }),
      objectField('contact', {
        phone: field({ name: 'phone', type: 'tel' }),
        note: field({ name: 'note', type: 'text' }),
      }),
      blocksField('body', {
        columns: {
          left: blocksField('left', { text: { text: field({ name: 'text', type: 'writer' }) } }),
        },
      }),
      objectField('empty', { note: field({ name: 'note', type: 'text' }) }),
    ]

    expect(
      createViewContent(fields, {
        faq: [
          { question: 'How long?', style: 'bold' },
          { question: '', style: 'plain' },
        ],
        contact: { phone: '+45 1', note: '' },
        body: [
          block({
            type: 'columns',
            content: { left: [block({ type: 'text', content: { text: '<p>Nested</p>' } })] },
          }),
        ],
        empty: { note: '' },
      }),
    ).toEqual({
      faq: [{ question: 'How long?' }],
      contact: { phone: '+45 1' },
      body: [
        {
          type: 'columns',
          content: { left: [{ type: 'text', content: { text: '<p>Nested</p>' } }] },
        },
      ],
    })
  })
})
