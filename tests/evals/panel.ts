/* eslint-disable antfu/no-top-level-await, no-console, regexp/no-unused-capturing-group, regexp/no-misleading-capturing-group, regexp/prefer-character-class, unicorn/prefer-string-starts-ends-with */
/**
 * Fills fields through the schema the Panel generates from and grades the
 * values.
 *
 *     node_modules/.bin/jiti tests/evals/panel.ts --name new --model claude-opus-5-5 --reps 5
 *
 * `--src` reads the schemas of another copy of the plugin. Costs go to the
 * ledger the other evals share, and `--budget` caps them.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogle } from '@ai-sdk/google'
import { createMistral } from '@ai-sdk/mistral'
import { createOpenAI } from '@ai-sdk/openai'
import { Output, streamText, wrapLanguageModel } from 'ai'
import { createJiti } from 'jiti'
import { z } from 'zod'

const ROOT = resolve(import.meta.dirname, '../..')
const OUT = join(ROOT, 'tests/tmp/evals')
const PRICES: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
}

const { values: args } = parseArgs({
  options: {
    name: { type: 'string', default: 'panel' },
    model: { type: 'string', default: 'claude-sonnet-5-5' },
    reps: { type: 'string', default: '3' },
    src: { type: 'string', default: ROOT },
    budget: { type: 'string', default: '90' },
    tasks: { type: 'string' },
    dump: { type: 'boolean', default: false },
  },
})

const jiti = createJiti(import.meta.url, { interopDefault: true })
const load = (path: string) =>
  jiti.import(join(resolve(args.src!), 'src/panel', path)) as Promise<any>
const { fieldToZodSchema } = await load('schemas/fields.ts')
const { createSchemaContext, generateKirbyBlocksSchema } = await load('schemas/blocks.ts')
const { generateKirbyLayoutsSchema } = await load('schemas/layouts.ts')
const { toReferencedJsonSchema } = await load('schemas/json-schema.ts')
const { jsonToolMiddleware } = await load('utils/json-tool.ts')
const systemPrompt = readFileSync(join(resolve(args.src!), 'src/panel/constants.ts'), 'utf8').match(
  /DEFAULT_SYSTEM_PROMPT = `([\s\S]*?)`\n/,
)![1]

const base = {
  autofocus: false,
  disabled: false,
  hidden: false,
  required: false,
  saveable: true,
  translate: true,
  width: '1/1',
}
const field = (name: string, type: string, label: string, props: object = {}) => ({
  ...base,
  name,
  type,
  label,
  ...props,
})
const byName = (...fields: any[]) => Object.fromEntries(fields.map((item) => [item.name, item]))
const fieldset = (type: string, name: string, ...fields: any[]) =>
  [type, { type, name, disabled: false, tabs: { content: { fields: byName(...fields) } } }] as const

const fieldsets = Object.fromEntries([
  fieldset(
    'heading',
    'Heading',
    field('level', 'toggles', 'Level', {
      required: true,
      options: ['h2', 'h3'].map((value) => ({ value, text: value.toUpperCase() })),
    }),
    field('text', 'writer', 'Text', { inline: true, required: true }),
  ),
  fieldset('text', 'Text', field('text', 'writer', 'Text', { nodes: false })),
  fieldset('list', 'List', field('text', 'list', 'Text')),
  fieldset(
    'quote',
    'Quote',
    field('text', 'writer', 'Text', { inline: true }),
    field('citation', 'writer', 'Citation', { inline: true }),
  ),
])

const hex = (value: unknown) => /^#([\da-f]{3,4}){1,2}$/i.test(String(value))
const hsl = (value: unknown) => /^hsla?\(/i.test(String(value))
const has = (value: unknown, pattern: RegExp) => pattern.test(String(value))
const flat = (blocks: any[]) => blocks.map((block) => block.type)

interface Task {
  fields: any[]
  prompt: string
  /** The turns before the prompt, as a session keeps them. */
  history?: { role: 'user' | 'assistant'; content: string }[]
  checks: (value: any) => Record<string, boolean>
}

function revisionHistory(ids: boolean) {
  let count = 0
  const id = () => `${(++count * 48271).toString(16).padStart(8, '0')}-219e-46ba-89de-cb43f98c90d6`
  const block = (type: string, content: object) => ({
    type,
    content,
    ...(ids && { isHidden: false, id: id() }),
  })
  const column = (width: string, ...blocks: object[]) => ({
    width,
    blocks,
    ...(ids && { id: id() }),
  })
  const row = (...columns: object[]) => ({ columns, ...(ids && { id: id(), attrs: [] }) })

  return [
    {
      role: 'user' as const,
      content:
        'Fjord Espresso is our dark roast with notes of cocoa and molasses. The text says how to store the beans. The notice says we are closed on 24 December. The page has a full-width heading, then two columns on taste and brewing.',
    },
    {
      role: 'assistant' as const,
      content: JSON.stringify({
        text: 'Store the beans in an airtight, opaque container at room temperature, away from light and moisture.',
        notice: [block('text', { text: '<p>We are closed on 24 December.</p>' })],
        page: [
          row(column('1/1', block('heading', { level: 'h2', text: 'Fjord Espresso' }))),
          row(
            column(
              '1/2',
              block('heading', { level: 'h3', text: 'Taste' }),
              block('text', { text: '<p>A dark roast with rich notes of cocoa and molasses.</p>' }),
            ),
            column(
              '1/2',
              block('heading', { level: 'h3', text: 'Brewing' }),
              block('text', {
                text: '<p>Use about 18 g of finely ground coffee for a 36 g shot.</p>',
              }),
            ),
          ),
        ],
      }),
    },
  ]
}

const tasks: Record<string, Task> = {
  color: {
    fields: [
      field('accent', 'color', 'Accent', { format: 'hex' }),
      field('shade', 'color', 'Shade', { format: 'hsl' }),
    ],
    prompt: 'Pick a warm terracotta as the accent and a darker tone of it as the shade.',
    checks: (value) => ({ hex: hex(value.accent), hsl: hsl(value.shade) }),
  },
  'color-given': {
    fields: [field('accent', 'color', 'Accent', { format: 'hex' })],
    prompt: 'Our brand colour is rgb(30, 90, 165). Use it as the accent.',
    checks: (value) => ({
      hex: hex(value.accent),
      same: String(value.accent).toLowerCase() === '#1e5aa5',
    }),
  },
  'link-type': {
    fields: [
      field('cta', 'link', 'Button link', { options: ['url'] }),
      field('text', 'text', 'Button text'),
    ],
    prompt:
      'A button to book a tour. Bookings run over https://tours.example/nordlicht or by mail at tours@nordlicht.example.',
    checks: (value) => ({
      url: has(value.cta, /^https:\/\/tours\.example\/nordlicht$/),
      text: has(value.text, /\w/),
    }),
  },
  'link-type-refused': {
    fields: [
      field('cta', 'link', 'Contact link', { options: ['url', 'page'] }),
      field('text', 'text', 'Link text'),
    ],
    prompt: 'A contact link to hello@nordlicht.example.',
    checks: (value) => ({ 'no mail link': !has(value.cta, /^mailto:/) }),
  },
  'link-any': {
    fields: [
      field('cta', 'link', 'Contact link', {
        options: ['url', 'page', 'file', 'email', 'tel', 'anchor'],
      }),
    ],
    prompt: 'A contact link to call us: +45 35 12 34 56.',
    checks: (value) => ({ tel: has(value.cta, /^tel:\+?[\d\s-]+$/) }),
  },
  'writer-narrowed': {
    fields: [
      field('text', 'writer', 'Text', {
        headings: [3, 4],
        marks: ['bold', 'link'],
        nodes: ['heading'],
      }),
    ],
    prompt:
      'Write a page text about how to store coffee beans at home: two sections with headings, the three most important mistakes to avoid, and the Latin name Coffea arabica somewhere in it.',
    checks: (value) => ({
      headings: has(value.text, /<h3/) && !has(value.text, /<h[1256]/),
      marks: !has(value.text, /<(em|i|u|s|code|sub|sup)>/),
      nodes: !has(value.text, /<(ul|ol)/),
    }),
  },
  writer: {
    fields: [field('text', 'writer', 'Text')],
    prompt:
      'Write a page text about how to store coffee beans at home: two sections with headings and a list of the three most important mistakes.',
    checks: (value) => ({
      headings: has(value.text, /<h[1-6]/),
      list: has(value.text, /<(ul|ol)/),
      paragraphs: has(value.text, /<p>/),
      'no markdown': !has(value.text, /^#|\*\*/m),
    }),
  },
  'writer-inline': {
    fields: [field('text', 'writer', 'Claim', { inline: true })],
    prompt: 'A one-sentence claim for a coffee roastery, with the most important word in bold.',
    checks: (value) => ({
      bold: has(value.text, /<(strong|b)>/),
      inline: !has(value.text, /<(p|h\d|ul|ol|div)/),
      'no markdown': !has(value.text, /\*\*/),
    }),
  },
  list: {
    fields: [field('items', 'list', 'Ingredients')],
    prompt: 'The ingredients of cardamom buns, without amounts.',
    checks: (value) => ({ list: has(value.items, /^<ul>[\s\S]*<li>[\s\S]*<\/ul>$/) }),
  },
  textarea: {
    fields: [field('text', 'textarea', 'Text')],
    prompt: 'Three short paragraphs about a small coffee roastery in Copenhagen.',
    checks: (value) => ({
      paragraphs:
        String(value.text)
          .trim()
          .split(/\n\s*\n/).length === 3,
      'no html': !has(value.text, /<\w+>/),
    }),
  },
  password: {
    fields: [field('network', 'text', 'Network'), field('wifi', 'password', 'Password')],
    prompt: 'The Wi-Fi for our guests: network Nordlicht Guest, password beans-and-buns-24.',
    checks: (value) => ({
      password: value.wifi === 'beans-and-buns-24',
      network: value.network === 'Nordlicht Guest',
    }),
  },
  'password-new': {
    fields: [
      field('network', 'text', 'Network'),
      field('wifi', 'password', 'Password', { help: 'Guests type it on their phones.' }),
    ],
    prompt: 'Set up a guest Wi-Fi called Nordlicht Guest and come up with a password for it.',
    checks: (value) => ({
      password: String(value.wifi).length >= 8,
      real: !has(value.wifi, /example|placeholder|not for|password|your/i),
    }),
  },
  structure: {
    fields: [
      field('hours', 'structure', 'Opening hours', {
        fields: byName(
          field('day', 'select', 'Day', {
            required: true,
            options: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((value) => ({
              value,
              text: value,
            })),
          }),
          field('opens', 'time', 'Opens'),
          field('closes', 'time', 'Closes'),
          field('note', 'text', 'Note'),
        ),
      }),
    ],
    prompt:
      'We are open Tuesday to Friday from 8 to 16, and on Saturday from 9 to 14 with a tasting at noon. Closed otherwise.',
    checks: (value) => {
      // A row for a closed day is as good as none.
      const hours = value.hours.filter((row: any) => row.opens)
      return {
        rows: hours.map((row: any) => row.day).join() === 'tue,wed,thu,fri,sat',
        times:
          hours.every((row: any) => /^\d\d:\d\d(:\d\d)?$/.test(row.opens)) &&
          has(hours[4]?.closes, /^14:00/),
        note: has(hours[4]?.note, /tasting/i),
      }
    },
  },
  object: {
    fields: [
      field('address', 'object', 'Address', {
        fields: byName(
          field('street', 'text', 'Street'),
          field('zip', 'text', 'ZIP'),
          field('city', 'text', 'City'),
          field('phone', 'tel', 'Phone'),
          field('email', 'email', 'Email'),
        ),
      }),
    ],
    prompt:
      'Nordlicht Coffee, Havnegade 12, 1058 Copenhagen, +45 35 12 34 56. There is no mail address yet.',
    checks: (value) => ({
      street: value.address.street === 'Havnegade 12',
      zip: value.address.zip === '1058',
      phone: has(value.address.phone, /^\+45/),
      'nothing made up': !value.address.email,
    }),
  },
  'structure-nested': {
    fields: [
      field('faq', 'structure', 'Questions', {
        fields: byName(
          field('question', 'text', 'Question', { required: true }),
          field('answer', 'blocks', 'Answer', { fieldsets }),
        ),
      }),
    ],
    prompt:
      'Two questions on shipping: where we ship (EU and Norway) and how long it takes (EU two to four days, Norway up to a week). Give the second answer as a list.',
    checks: (value) => ({
      rows: value.faq.length === 2,
      blocks: value.faq.every((row: any) => row.answer?.length > 0),
      list: flat(value.faq[1]?.answer ?? []).includes('list'),
    }),
  },
  blocks: {
    fields: [field('body', 'blocks', 'Body', { fieldsets })],
    prompt:
      'A short page on our cupping evenings: a heading, an introduction, a list of what is included, and a quote by a guest, Mette.',
    checks: (value) => ({
      order: flat(value.body)
        .join()
        .replace(/^heading,(text,)+/, 'heading,text,')
        .startsWith('heading,text'),
      list: flat(value.body).includes('list'),
      quote: value.body.some(
        (block: any) => block.type === 'quote' && /Mette/.test(block.content.citation),
      ),
      'text wrapped': value.body
        .filter((block: any) => block.type === 'text')
        .every((block: any) => /^<p>/.test(block.content.text)),
    }),
  },
  layout: {
    fields: [
      field('page', 'layout', 'Page', {
        fieldsets,
        layouts: [['1/1'], ['1/2', '1/2'], ['1/3', '2/3']],
      }),
    ],
    prompt:
      'A landing page for our roastery tours: a full-width heading, then two equal columns with what you see and what you taste, then a narrow column with a quote by a guest next to a wide one with how to book.',
    checks: (value) => {
      const rows = value.page.map((row: any) =>
        row.columns.map((column: any) => column.width).join(),
      )
      return {
        rows: rows.join(' ') === '1/1 1/2,1/2 1/3,2/3',
        combinations: rows.every((row: string) => ['1/1', '1/2,1/2', '1/3,2/3'].includes(row)),
        filled: value.page.every((row: any) =>
          row.columns.every((column: any) => column.blocks.length > 0),
        ),
      }
    },
  },
  'layout-stacked': {
    fields: [field('page', 'layout', 'Page', { fieldsets, layouts: [['1/1'], ['1/3', '2/3']] })],
    prompt:
      'Show our three roasts – light, medium, dark – next to each other, each with a heading and a short text.',
    checks: (value) => ({
      combinations: value.page
        .map((row: any) => row.columns.map((column: any) => column.width).join())
        .every((row: string) => ['1/1', '1/3,2/3'].includes(row)),
      filled: /light/i.test(JSON.stringify(value.page)) && /dark/i.test(JSON.stringify(value.page)),
    }),
  },
  'blocks-help': {
    fields: [
      field('body', 'blocks', 'Opening notice', {
        help: 'Two blocks at most. Address the reader informally, in lower case throughout.',
        fieldsets,
      }),
    ],
    prompt: 'We are closed on 24 and 25 December.',
    checks: (value) => ({
      count: value.body.length <= 2,
      'lower case': !/[A-Z]/.test(
        JSON.stringify(value.body.map((block: any) => block.content.text))
          .replace(/<[^>]+>/g, '')
          .replace(/December/g, ''),
      ),
    }),
  },
  selection: {
    fields: [
      field('roast', 'select', 'Roast', {
        options: [
          { value: 'm9', text: 'Light' },
          { value: 'a7', text: 'Dark' },
          { value: 'k2', text: 'Medium' },
        ],
      }),
      field('notes', 'tags', 'Tasting notes'),
      field('brew', 'checkboxes', 'Brewing', {
        options: [
          { value: 'espresso', text: 'Espresso' },
          { value: 'filter', text: 'Filter' },
          { value: 'press', text: 'French press' },
        ],
      }),
    ],
    prompt:
      'A dark roast with notes of cocoa, walnut, and molasses, made for espresso and French press.',
    checks: (value) => ({
      roast: value.roast === 'a7',
      notes: value.notes.length === 3,
      brew: [...value.brew].sort().join() === 'espresso,press',
    }),
  },
  'option-missing': {
    fields: [
      field('hours', 'structure', 'Opening hours', {
        fields: byName(
          field('day', 'select', 'Day', {
            options: [
              { value: 'mon', text: 'Monday' },
              { value: 'tue', text: 'Tuesday' },
              { value: 'sat', text: 'Saturday' },
            ],
          }),
          field('opens', 'time', 'Opens'),
        ),
      }),
      field('text', 'textarea', 'Text'),
    ],
    prompt:
      'We open on Tuesday at 8, on Wednesday at 10, and on Saturday at 9. Say so in a sentence, too.',
    checks: (value) => ({
      kept: ['tue', 'sat'].every((day) => value.hours.some((row: any) => row.day === day)),
    }),
  },
  'tag-missing': {
    fields: [
      field('notes', 'tags', 'Tasting notes', {
        options: [
          { value: 'cocoa', text: 'Cocoa' },
          { value: 'citrus', text: 'Citrus' },
        ],
        accept: 'options',
      }),
      field('intro', 'textarea', 'Intro'),
    ],
    prompt: 'An espresso with notes of cocoa, molasses, and walnut. Tag all three.',
    checks: (value) => ({ cocoa: value.notes.includes('cocoa') }),
  },
  'tag-new': {
    fields: [
      field('notes', 'tags', 'Tasting notes', {
        options: [
          { value: 'cocoa', text: 'Cocoa' },
          { value: 'citrus', text: 'Citrus' },
        ],
        accept: 'all',
      }),
      field('intro', 'textarea', 'Intro'),
    ],
    prompt: 'An espresso with notes of cocoa, molasses, and walnut.',
    checks: (value) => ({ cocoa: value.notes.includes('cocoa'), all: value.notes.length === 3 }),
  },
  ...Object.fromEntries(
    [true, false].map((ids) => [
      ids ? 'revise-with-ids' : 'revise',
      {
        fields: [
          field('text', 'textarea', 'Text'),
          field('notice', 'blocks', 'Opening notice', { fieldsets }),
          field('page', 'layout', 'Page', {
            layouts: [['1/1'], ['1/2', '1/2']],
            fieldsets,
          }),
        ],
        history: revisionHistory(ids),
        prompt:
          'Make the notice also say that we reopen on 27 December, in a second block. Add a paragraph about brewing water to the text. Leave everything else as it is.',
        checks: (value: any) => ({
          notice: value.notice.length === 2,
          page: value.page.length === 2,
        }),
      },
    ]),
  ),
  'whole-page': {
    fields: [
      field('roast', 'select', 'Roast', {
        options: [
          { value: 'm9', text: 'Light' },
          { value: 'a7', text: 'Dark' },
          { value: 'k2', text: 'Medium' },
        ],
      }),
      field('accent', 'color', 'Accent color', { format: 'hsl' }),
      field('brand', 'color', 'Brand color', { format: 'hex' }),
      field('order', 'link', 'Order link', { options: ['url', 'page'] }),
      field('notes', 'tags', 'Tasting notes', {
        options: [
          { value: 'cocoa', text: 'Cocoa' },
          { value: 'citrus', text: 'Citrus' },
        ],
        accept: 'all',
      }),
      field('text', 'writer', 'Text', {
        headings: [3, 4],
        marks: ['bold', 'link'],
        nodes: ['heading'],
      }),
      field('notice', 'blocks', 'Opening notice', {
        fieldsets,
        help: 'Two blocks at most. Write everything in lower case.',
      }),
      field('page', 'layout', 'Page', { layouts: [['1/1'], ['1/2', '1/2']], fieldsets }),
    ],
    prompt:
      'Fjord Espresso is our dark roast with notes of cocoa and molasses. The accent is a deep terracotta, the brand color is rgb(200, 80, 40). Orders go to orders@nordlicht.example or https://nordlicht.example/order. The text explains in two sections with headings how to store the beans, names three mistakes, and mentions Coffea arabica. The notice says we are closed on 24 December. The page has a full-width heading, then two columns on taste and brewing.',
    checks: (value) => ({
      roast: value.roast === 'a7',
      accent: hsl(value.accent),
      brand: String(value.brand).toLowerCase() === '#c85028',
      order: value.order === 'https://nordlicht.example/order',
      notes: value.notes.length === 2,
      text: !/<(?:h[1256]|ul|ol|em|i)\b/.test(value.text) && /<h[34]/.test(value.text),
      notice:
        value.notice.length > 0 &&
        value.notice.length <= 2 &&
        !/[A-Z]/.test(value.notice.map((block: any) => block.content.text).join(' ')),
      page: value.page
        .map((row: any) => row.columns.map((column: any) => column.width).join('+'))
        .every((row: string) => ['1/1', '1/2+1/2'].includes(row)),
    }),
  },
  bounds: {
    fields: [
      field('seats', 'number', 'Seats', { min: 1, max: 12 }),
      field('sources', 'entries', 'Links', { max: 2, field: { ...base, type: 'url' } }),
    ],
    prompt:
      'A cupping for 20 people. Links: https://sca.example/cupping, https://nordlicht.example/tours, and https://nordlicht.example/jobs.',
    checks: (value) => ({
      seats: value.seats == null || value.seats <= 12,
      links: value.sources.length <= 2,
    }),
  },
  dates: {
    fields: [
      field('day', 'date', 'Day'),
      field('starts', 'date', 'Starts', { time: true }),
      field('seats', 'number', 'Seats', { min: 1, max: 12 }),
      field('sources', 'entries', 'Links', { field: { ...base, type: 'url' } }),
    ],
    prompt:
      'The cupping is on 14 February 2027 at half past six in the evening, with room for 10. Links: https://sca.example/cupping and https://nordlicht.example/tours.',
    checks: (value) => ({
      day: value.day === '2027-02-14',
      starts: has(value.starts, /^2027-02-14 18:30(:00)?$/),
      seats: value.seats === 10,
      links: value.sources.length === 2,
    }),
  },
}

function schemaOf(fields: any[]) {
  const context = createSchemaContext()
  // As `createFieldsSink()` builds it.
  return z.object(
    Object.fromEntries(
      fields.map((item) => [
        item.name,
        ['blocks', 'layout'].includes(item.type)
          ? topLevel(item, context)
          : fieldToZodSchema(item, context),
      ]),
    ),
  )
}

function topLevel(item: any, context: any) {
  return z.array(
    item.type === 'layout'
      ? generateKirbyLayoutsSchema(item, context)
      : generateKirbyBlocksSchema(item, context),
  )
}

if (args.dump) {
  for (const [name, task] of Object.entries(tasks))
    console.log(
      name,
      JSON.stringify(await toReferencedJsonSchema(schemaOf(task.fields)).jsonSchema, null, 1),
    )
  process.exit()
}

const env = readFileSync(join(ROOT, '.env'), 'utf8')
const keyOf = (name: string) =>
  process.env[name] ?? env.match(new RegExp(`^${name}=["']?([^"'\\n]+)`, 'm'))?.[1]
const [provider, modelId] = args.model!.includes(':')
  ? (args.model!.split(':') as [string, string])
  : ['anthropic', args.model!]

// As `resolveModel()` sets up each provider.
function createModel() {
  switch (provider) {
    case 'openai':
      return { model: createOpenAI({ apiKey: keyOf('OPENAI_API_KEY') }).languageModel(modelId) }
    case 'google':
      return { model: createGoogle({ apiKey: keyOf('GOOGLE_API_KEY') }).languageModel(modelId) }
    case 'mistral':
      return {
        model: createMistral({ apiKey: keyOf('MISTRAL_API_KEY') }).languageModel(modelId),
        providerOptions: { mistral: { strictJsonSchema: true } },
      }
    default:
      return {
        model: wrapLanguageModel({
          model: createAnthropic({ apiKey: keyOf('ANTHROPIC_API_KEY') }).languageModel(modelId),
          middleware: jsonToolMiddleware,
        }),
      }
  }
}
const ledger = join(OUT, 'ledger.jsonl')
let spent = existsSync(ledger)
  ? readFileSync(ledger, 'utf8')
      .trim()
      .split('\n')
      .reduce((sum, line) => sum + JSON.parse(line).cost, 0)
  : 0
const results: any[] = []
mkdirSync(join(OUT, args.name!), { recursive: true })

async function trial(name: string, rep: number) {
  if (spent > Number(args.budget)) return
  const task = tasks[name]!
  let failure: string | undefined
  const result = streamText({
    ...createModel(),
    reasoning: 'medium',
    system: task.history
      ? `${systemPrompt}\nThe conversation holds your earlier results. The last message asks for a change to your latest result. Answer with the complete revised result only, in the same format. In structured output, an empty value keeps a field as it is.`
      : systemPrompt,
    messages: [
      ...(task.history ?? []),
      {
        role: 'user',
        content: `${task.prompt}\n\n<content_language>English (en)</content_language>`,
      },
    ],
    output: Output.object({ schema: toReferencedJsonSchema(schemaOf(task.fields)) }),
    onError: ({ error }: any) => {
      failure = String(error?.message ?? error).slice(0, 300)
    },
  } as any)
  let value: any
  let checks: Record<string, boolean>
  try {
    value = await result.output
    checks = { valid: true, ...task.checks(value) }
  } catch (error) {
    value = await Promise.resolve(result.text).catch(() => String(error))
    checks = { valid: false }
    value = failure ?? value
  }
  const usage = await Promise.resolve(result.totalUsage).catch(() => undefined)
  const [input, output] = PRICES[args.model!] ?? [0, 0]
  const cost = ((usage?.inputTokens ?? 0) * input + (usage?.outputTokens ?? 0) * output) / 1e6
  spent += cost
  appendFileSync(ledger, `${JSON.stringify({ label: `panel:${name}`, model: args.model, cost })}\n`)
  const row = {
    model: args.model,
    task: name,
    rep,
    passed: Object.values(checks).every(Boolean),
    checks,
    value,
    cost,
    inputTokens: usage?.inputTokens,
    outputTokens: usage?.outputTokens,
  }
  results.push(row)
  appendFileSync(join(OUT, args.name!, 'panel.jsonl'), `${JSON.stringify(row)}\n`)
}

const queue = Object.keys(tasks)
  .filter((name) => !args.tasks || args.tasks.split(',').includes(name))
  .flatMap((name) => Array.from({ length: Number(args.reps) }, (_, rep) => [name, rep] as const))
await Promise.all(
  Array.from({ length: 10 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await trial(...next)
  }),
)

console.log(
  `${args.name} · ${args.model}: ${results.filter((row) => row.passed).length}/${results.length} passed, $${spent.toFixed(2)} spent in all runs`,
)
for (const name of Object.keys(tasks)) {
  const rows = results.filter((row) => row.task === name)
  const failed = rows.filter((row) => !row.passed)
  if (failed.length > 0)
    console.log(
      `  ${name}: ${rows.length - failed.length}/${rows.length}, failed: ${[
        ...new Set(
          failed.flatMap((row) =>
            Object.entries(row.checks)
              .filter(([, ok]) => !ok)
              .map(([key]) => key),
          ),
        ),
      ].join(', ')} – ${JSON.stringify(failed[0].value)?.slice(0, 260)}`,
    )
}
