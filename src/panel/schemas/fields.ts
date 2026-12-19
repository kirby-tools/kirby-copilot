import type {
  KirbyBlocksFieldProps,
  KirbyColorFieldProps,
  KirbyDateFieldProps,
  KirbyEntriesFieldProps,
  KirbyFieldProps,
  KirbyLinkFieldProps,
  KirbyListFieldProps,
  KirbyNumberFieldProps,
  KirbyObjectFieldProps,
  KirbyOptionsFieldProps,
  KirbyRangeFieldProps,
  KirbyStructureFieldProps,
  KirbyTextFieldProps,
  KirbyWriterFieldProps,
} from 'kirby-types'
import type { SchemaBuilder, SchemaContext } from './types'
import { z } from 'zod'
import fieldHints from '../../field-hints.json'
import {
  isGeneratedField,
  isOptionsField,
  isWithinEnumLimit,
  resolveOptionValues,
  takesNewValues,
} from '../utils/fields'

type LinkType = KirbyLinkFieldProps['options'][number]

/** The link types a `link` field takes by default. */
const LINK_TYPE_FORMATS: Partial<Record<LinkType, string>> = {
  url: 'a URL (https://...)',
  page: 'a page by its UUID (page://...)',
  file: 'a file by its UUID (file://...)',
  email: 'an email address (mailto:...)',
  tel: 'a phone number (tel:...)',
  anchor: 'an anchor (#section)',
}

const MARK_TAGS: Record<string, string> = {
  bold: '<strong>',
  italic: '<em>',
  underline: '<u>',
  strike: '<s>',
  code: '<code>',
  link: '<a href="https://...">',
  email: '<a href="mailto:...">',
  sub: '<sub>',
  sup: '<sup>',
}

const LIST_NODES = [
  { name: 'bulletList', tag: '<ul>' },
  { name: 'orderedList', tag: '<ol>' },
]

const FIELD_TYPE_TO_SCHEMA: Record<string, SchemaBuilder> = {
  text: (field) =>
    createTextSchema(field as KirbyTextFieldProps, `"${field.label}", ${fieldHints.text}`),
  textarea: (field) =>
    createTextSchema(field as KirbyTextFieldProps, `"${field.label}", ${fieldHints.textarea}`),
  markdown: (field) =>
    createTextSchema(field as KirbyTextFieldProps, `"${field.label}", ${fieldHints.markdown}`),
  slug: (field) =>
    createTextSchema(field as KirbyTextFieldProps, `"${field.label}", ${fieldHints.slug}`),
  url: (field) =>
    createTextSchema(field as KirbyTextFieldProps, `"${field.label}", ${fieldHints.url}`),
  email: (field) =>
    createTextSchema(field as KirbyTextFieldProps, `"${field.label}", ${fieldHints.email}`),
  password: (field) =>
    createTextSchema(field as KirbyTextFieldProps, `"${field.label}", ${fieldHints.password}`),
  tel: (field) =>
    createTextSchema(field as KirbyTextFieldProps, `"${field.label}", ${fieldHints.tel}`),

  writer: (field) =>
    createTextSchema(
      field as KirbyWriterFieldProps,
      `"${field.label}", ${
        (field as KirbyWriterFieldProps).inline === true
          ? fieldHints.inlineWriter
          : fieldHints.writer
      }`,
    ),
  list: (field) => z.string().describe(`"${field.label}", ${fieldHints.list}`),

  number: (field) => createNumericSchema(field as KirbyNumberFieldProps),
  range: (field) => createNumericSchema(field as KirbyRangeFieldProps),

  toggle: (field) => z.boolean().describe(`"${field.label}", ${fieldHints.toggle}`),

  // Single selection fields (all store a single string value).
  select: (field) => createSingleSelectionSchema(field as KirbyOptionsFieldProps),
  radio: (field) => createSingleSelectionSchema(field as KirbyOptionsFieldProps),
  toggles: (field) => createSingleSelectionSchema(field as KirbyOptionsFieldProps),

  // Multiple selection fields (all store arrays of strings).
  checkboxes: (field) => createMultipleSelectionSchema(field as KirbyOptionsFieldProps),
  multiselect: (field) => createMultipleSelectionSchema(field as KirbyOptionsFieldProps),
  tags: (field) => createMultipleSelectionSchema(field as KirbyOptionsFieldProps),

  date: (field) =>
    z
      .string()
      .describe(
        `"${field.label}", ${
          (field as KirbyDateFieldProps).time ? fieldHints.dateWithTime : fieldHints.date
        }`,
      ),
  time: (field) => z.string().describe(`"${field.label}", ${fieldHints.time}`),

  color: (field) => {
    const format = (field as KirbyColorFieldProps).format ?? 'hex'

    return z.string().describe(`"${field.label}", ${fieldHints[`${format}Color`]}`)
  },

  link: (field) => {
    const { options = [] } = field as KirbyLinkFieldProps
    const defaultTypes = Object.keys(LINK_TYPE_FORMATS) as LinkType[]
    const isNarrowed = options.length > 0 && defaultTypes.some((type) => !options.includes(type))
    const formats = options.map((type) => LINK_TYPE_FORMATS[type] ?? 'any other text').join(' or ')
    // A narrowed field never names the other types, which a model would use.
    const hint = isNarrowed
      ? `a link, which must be ${formats}.${options.includes('custom') ? '' : ' Any other link is invalid.'}`
      : fieldHints.link

    return z.string().describe(`"${field.label}", ${hint}`)
  },

  // Without `fields` or block schemas, a field has no shape a provider's strict
  // mode accepts.
  structure: (field, context) => {
    const objectSchema = createNestedFieldsSchema(field as KirbyStructureFieldProps, context)
    if (!objectSchema) return

    return z.array(objectSchema).describe(`"${field.label}", ${fieldHints.structure}`)
  },

  object: (field, context) => {
    const objectSchema = createNestedFieldsSchema(field as KirbyObjectFieldProps, context)
    if (!objectSchema) return

    return objectSchema.describe(`"${field.label}", ${fieldHints.object}`)
  },

  blocks: (field, context) => {
    const blockSchemas =
      context?.generateBlockSchemas((field as KirbyBlocksFieldProps).fieldsets) ?? []
    if (blockSchemas.length === 0) return

    const blockUnion = blockSchemas.length > 1 ? z.union(blockSchemas) : blockSchemas[0]!

    return z.array(blockUnion).describe(`"${field.label}", ${fieldHints.blocks}`)
  },

  entries: (field) => {
    const entriesField = field as KirbyEntriesFieldProps
    const innerField = entriesField.field

    const entryField: KirbyFieldProps = {
      ...innerField,
      name: 'entry',
      label: field.label || 'Entry',
    }

    const innerSchema = FIELD_TYPE_TO_SCHEMA[innerField.type]!(entryField)
    if (!innerSchema) return

    let arraySchema = z.array(
      innerSchema.describe([innerSchema.description, ...describeLimits(entryField)].join('\n')),
    )

    if (entriesField.min != null) arraySchema = arraySchema.min(entriesField.min)
    if (entriesField.max != null) arraySchema = arraySchema.max(entriesField.max)

    return arraySchema.describe(`"${field.label}", ${fieldHints.entries}`)
  },
}

/** Leaves out a blocks field, itself or nested, without a `context` to build its block schemas. */
export function fieldToZodSchema(
  field: KirbyFieldProps,
  context?: SchemaContext,
): z.ZodType | undefined {
  const schemaBuilder = FIELD_TYPE_TO_SCHEMA[field.type]

  if (!schemaBuilder) {
    console.warn(`[Copilot] Skipping unsupported field type: ${field.type}`)
    return
  }

  let schema = schemaBuilder(field, context)
  if (!schema) return

  const guidance = [
    ...describeLimits(field),
    field.help && `Help: ${field.help}`,
    field.placeholder && `Placeholder: ${field.placeholder}`,
    field.required !== true && field.type !== 'toggle' && 'May stay empty.',
  ].filter(Boolean)

  if (guidance.length > 0) {
    schema = schema.describe([schema.description, ...guidance].join('\n'))
  }

  if (field.required === true) {
    const schemaType = schema._zod?.def?.type

    // A required field must not come back empty, so give it a minimum unless
    // the blueprint already defined one.
    if (schemaType === 'string') {
      if ((schema as z.ZodString).minLength == null) {
        schema = (schema as z.ZodString).min(1)
      }
    } else if (schemaType === 'array') {
      const hasMinCheck = (schema as z.ZodArray<z.ZodType>)._zod?.def?.checks?.some(
        (check) => check._zod?.def?.check === 'min_length',
      )
      if (!hasMinCheck) {
        schema = (schema as z.ZodArray<z.ZodType>).min(1)
      }
    }
  } else {
    schema = allowEmpty(schema)
  }

  return schema
}

/** Describes one item of a blocks or layout field, whose schema stands without the field's own. */
export function describeItem(
  field: Partial<Pick<KirbyFieldProps, 'label' | 'help'>>,
  hint: string,
) {
  return [field.label ? `In "${field.label}", ${hint}` : hint, field.help && `Help: ${field.help}`]
    .filter(Boolean)
    .join('\n')
}

/**
 * Names what the blueprint narrows a field to, and the options its schema
 * doesn't show. The schema takes any string for the former, and Kirby stores
 * what the field's Panel input wouldn't offer.
 */
function describeLimits(field: KirbyFieldProps): string[] {
  if (isOptionsField(field)) return describeOptions(field)

  switch (field.type) {
    case 'writer':
    case 'list':
      return describeFormatting(field as KirbyWriterFieldProps | KirbyListFieldProps)
    default:
      return []
  }
}

function describeOptions(field: KirbyOptionsFieldProps): string[] {
  const valuedOptions = (field.options ?? []).filter(({ value }) => value != null && value !== '')
  const isLabeled = valuedOptions.some(
    ({ value, text }) => text != null && String(text).toLowerCase() !== String(value).toLowerCase(),
  )

  if (valuedOptions.length === 0 || (!isLabeled && isWithinEnumLimit(field))) return []

  const names = valuedOptions.map(({ value, text }) =>
    isLabeled ? `${value} (${text ?? value})` : value,
  )

  return [`Options: ${names.join(', ')}`]
}

function describeFormatting(field: KirbyWriterFieldProps | KirbyListFieldProps): string[] {
  const limits: string[] = []
  const marks = resolveExtensions(field.marks)

  if (marks) {
    const excludedTags = Object.keys(MARK_TAGS)
      .filter((name) => !marks.includes(name))
      .map((name) => MARK_TAGS[name])

    if (marks.length === 0) limits.push('No inline formatting.')
    else if (excludedTags.length > 0) limits.push(`Not allowed: ${excludedTags.join(', ')}.`)
  }

  if (field.type === 'writer' && (field as KirbyWriterFieldProps).inline === true) return limits

  const nodes = resolveExtensions(field.nodes)
  const lists = LIST_NODES.filter(({ name }) => !nodes || nodes.includes(name))

  if (field.type === 'writer') {
    const { headings } = field as KirbyWriterFieldProps

    if ((nodes && !nodes.includes('heading')) || headings?.length === 0) {
      limits.push('No headings.')
    } else if (headings && headings.length < 6) {
      limits.push(`Only these headings: ${headings.map((level) => `<h${level}>`).join(', ')}.`)
    }

    if (lists.length === 0) limits.push('No lists.')
  }

  if (lists.length === 1) limits.push(`Only this list type: ${lists[0]!.tag}.`)

  return limits
}

/** Returns the names a `marks` or `nodes` prop allows, or nothing when it allows all. */
function resolveExtensions(extensionsOption: KirbyWriterFieldProps['marks']): string[] | undefined {
  if (extensionsOption == null || extensionsOption === true) return
  if (extensionsOption === false) return []

  const names = Array.isArray(extensionsOption)
    ? extensionsOption
    : Object.keys(extensionsOption).filter(
        (name) => extensionsOption[name as keyof typeof extensionsOption] !== false,
      )

  return names.filter((name) => name !== 'clear')
}

/**
 * Prefers the type's own empty value over `.nullable()`: OpenAI accepts no
 * optional property, and Anthropic caps the nullable ones in a response format.
 */
function allowEmpty(schema: z.ZodType): z.ZodType {
  if (['', [], false].some((value) => schema.safeParse(value).success)) {
    return schema
  }

  if (schema instanceof z.ZodEnum) {
    const options = [...(schema.options as string[]), '']
    return z.enum(options).describe(schema.description!)
  }

  return schema.nullable()
}

function createNestedFieldsSchema(
  field: KirbyStructureFieldProps | KirbyObjectFieldProps,
  context?: SchemaContext,
) {
  if (typeof field.fields !== 'object' || field.fields === null) return

  const nestedContentSchema: Record<string, z.ZodType> = {}

  for (const [fieldName, subField] of Object.entries(field.fields)) {
    if (!isGeneratedField(subField)) continue

    const schema = fieldToZodSchema(
      {
        ...subField,
        name: fieldName,
      },
      context,
    )
    if (schema) nestedContentSchema[fieldName] = schema
  }

  return z.object(nestedContentSchema).strict()
}

function createTextSchema(field: KirbyTextFieldProps | KirbyWriterFieldProps, description: string) {
  let schema = z.string()

  if (field.minlength != null) schema = schema.min(field.minlength)
  if (field.maxlength != null) schema = schema.max(field.maxlength)

  return schema.describe(description)
}

function createNumericSchema(field: KirbyNumberFieldProps | KirbyRangeFieldProps) {
  let schema = z.number()

  if (field.min != null) schema = schema.min(field.min)
  if (field.max != null) schema = schema.max(field.max)

  return schema.describe(`"${field.label}", ${fieldHints.number}`)
}

function createSingleSelectionSchema(field: KirbyOptionsFieldProps) {
  const values = resolveOptionValues(field)

  if (values.length > 0) {
    return (isWithinEnumLimit(field) ? z.enum(values) : z.string()).describe(
      `"${field.label}", ${fieldHints.predefinedSingleSelection}`,
    )
  }

  return z.string().describe(`"${field.label}", ${fieldHints.singleSelection}`)
}

function createMultipleSelectionSchema(field: KirbyOptionsFieldProps) {
  const values = resolveOptionValues(field)

  if (values.length > 0 && takesNewValues(field)) {
    return z.array(z.string()).describe(`"${field.label}", ${fieldHints.openMultipleSelection}`)
  }

  if (values.length > 0) {
    return z
      .array(isWithinEnumLimit(field) ? z.enum(values) : z.string())
      .describe(`"${field.label}", ${fieldHints.predefinedMultipleSelection}`)
  }

  return z.array(z.string()).describe(`"${field.label}", ${fieldHints.multipleSelection}`)
}
