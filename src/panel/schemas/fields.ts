import type {
  KirbyBlocksFieldProps,
  KirbyColorFieldProps,
  KirbyDateFieldProps,
  KirbyEntriesFieldProps,
  KirbyFieldProps,
  KirbyLinkFieldProps,
  KirbyNumberFieldProps,
  KirbyObjectFieldProps,
  KirbyOptionsFieldProps,
  KirbyRangeFieldProps,
  KirbyStructureFieldProps,
  KirbyTextFieldProps,
  KirbyWriterFieldProps,
} from "kirby-types";
import type { SchemaBuilder, SchemaContext } from "./types";
import { z } from "zod";
import fieldHints from "../../field-hints.json";
import { EXCLUDED_FIELD_TYPES } from "../constants";

type LinkType = KirbyLinkFieldProps["options"][number];

/** A list field takes marks and nodes as a writer field does. */
type FormattedFieldProps = Omit<KirbyWriterFieldProps, "type"> & {
  type: "writer" | "list";
};

/** The link types a `link` field takes by default. */
const LINK_TYPE_FORMATS: Partial<Record<LinkType, string>> = {
  url: "a URL (https://...)",
  page: "a page by its UUID (page://...)",
  file: "a file by its UUID (file://...)",
  email: "an email address (mailto:...)",
  tel: "a phone number (tel:...)",
  anchor: "an anchor (#section)",
};

const MARK_TAGS: Record<string, string> = {
  bold: "<strong>",
  italic: "<em>",
  underline: "<u>",
  strike: "<s>",
  code: "<code>",
  link: '<a href="https://...">',
  email: '<a href="mailto:...">',
  sub: "<sub>",
  sup: "<sup>",
};

const LIST_NODES = [
  { name: "bulletList", tag: "<ul>" },
  { name: "orderedList", tag: "<ol>" },
];

const FIELD_TYPE_TO_SCHEMA: Record<string, SchemaBuilder> = {
  text: (field) =>
    createTextSchema(
      field as KirbyTextFieldProps,
      `"${field.label}", ${fieldHints.text}`,
    ),
  textarea: (field) =>
    createTextSchema(
      field as KirbyTextFieldProps,
      `"${field.label}", ${fieldHints.textarea}`,
    ),
  markdown: (field) =>
    createTextSchema(
      field as KirbyTextFieldProps,
      `"${field.label}", ${fieldHints.markdown}`,
    ),
  slug: (field) =>
    createTextSchema(
      field as KirbyTextFieldProps,
      `"${field.label}", ${fieldHints.slug}`,
    ),
  url: (field) =>
    createTextSchema(
      field as KirbyTextFieldProps,
      `"${field.label}", ${fieldHints.url}`,
    ),
  email: (field) =>
    createTextSchema(
      field as KirbyTextFieldProps,
      `"${field.label}", ${fieldHints.email}`,
    ),
  password: (field) =>
    createTextSchema(
      field as KirbyTextFieldProps,
      `"${field.label}", ${fieldHints.password}`,
    ),
  tel: (field) =>
    createTextSchema(
      field as KirbyTextFieldProps,
      `"${field.label}", ${fieldHints.tel}`,
    ),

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

  toggle: (field) =>
    z.boolean().describe(`"${field.label}", ${fieldHints.toggle}`),

  // Single selection fields (all store a single string value).
  select: (field) =>
    createSingleSelectionSchema(field as KirbyOptionsFieldProps),
  radio: (field) =>
    createSingleSelectionSchema(field as KirbyOptionsFieldProps),
  toggles: (field) =>
    createSingleSelectionSchema(field as KirbyOptionsFieldProps),

  // Multiple selection fields (all store arrays of strings).
  checkboxes: (field) =>
    createMultipleSelectionSchema(field as KirbyOptionsFieldProps),
  multiselect: (field) =>
    createMultipleSelectionSchema(field as KirbyOptionsFieldProps),
  tags: (field) =>
    createMultipleSelectionSchema(field as KirbyOptionsFieldProps),

  date: (field) =>
    z
      .string()
      .describe(
        `"${field.label}", ${
          (field as KirbyDateFieldProps).time
            ? fieldHints.dateWithTime
            : fieldHints.date
        }`,
      ),
  time: (field) => z.string().describe(`"${field.label}", ${fieldHints.time}`),

  color: (field) => {
    const format = (field as KirbyColorFieldProps).format ?? "hex";

    return z
      .string()
      .describe(`"${field.label}", ${fieldHints[`${format}Color`]}`);
  },

  link: (field) => {
    const { options = [] } = field as KirbyLinkFieldProps;
    const defaultTypes = Object.keys(LINK_TYPE_FORMATS) as LinkType[];
    const isNarrowed =
      options.length > 0 &&
      defaultTypes.some((type) => !options.includes(type));
    const formats = options
      .map((type) => LINK_TYPE_FORMATS[type] ?? "any other text")
      .join(" or ");
    // A narrowed field never names the other types, which a model would use.
    const hint = isNarrowed
      ? `a link, which must be ${formats}.${options.includes("custom") ? "" : " Any other link is invalid."}`
      : fieldHints.link;

    return z.string().describe(`"${field.label}", ${hint}`);
  },

  // Without `fields` or block schemas, a field has no shape a provider's
  // strict mode accepts.
  structure: (field, context) => {
    const objectSchema = createNestedFieldsSchema(
      field as KirbyStructureFieldProps,
      context,
    );
    if (!objectSchema) return;

    return z
      .array(objectSchema)
      .describe(`"${field.label}", ${fieldHints.structure}`);
  },

  object: (field, context) => {
    const objectSchema = createNestedFieldsSchema(
      field as KirbyObjectFieldProps,
      context,
    );
    if (!objectSchema) return;

    return objectSchema.describe(`"${field.label}", ${fieldHints.object}`);
  },

  blocks: (field, context) => {
    const _field = field as KirbyBlocksFieldProps;
    const availableFieldsets = context?.fieldsets;
    const generateBlockSchema = context?.generateBlockSchema;

    if (!availableFieldsets?.length || !generateBlockSchema) return;

    let nestedFieldsets = availableFieldsets;
    if (_field.fieldsets) {
      const allowedTypes = Array.isArray(_field.fieldsets)
        ? _field.fieldsets
        : Object.keys(_field.fieldsets).filter(
            // Kirby disables a block type that is not translatable in the content language.
            (type) => !_field.fieldsets[type]?.disabled,
          );
      nestedFieldsets = availableFieldsets.filter((fieldset) =>
        allowedTypes.includes(fieldset.type),
      );
    }

    const blockSchemas = nestedFieldsets
      // No context passed to prevent further nesting.
      .map((fieldset) => generateBlockSchema(fieldset))
      .filter((schema) => schema != null);

    if (blockSchemas.length === 0) return;

    const blockUnion =
      blockSchemas.length > 1 ? z.union(blockSchemas) : blockSchemas[0]!;

    return z
      .array(blockUnion)
      .describe(`"${field.label}", ${fieldHints.blocks}`);
  },

  entries: (field) => {
    const _field = field as KirbyEntriesFieldProps;
    const innerField = _field.field;

    const tempField: KirbyFieldProps = {
      ...innerField,
      name: "entry",
      label: field.label || "Entry",
    };

    const innerSchema = FIELD_TYPE_TO_SCHEMA[innerField.type]!(tempField);
    if (!innerSchema) return;

    let arraySchema = z.array(
      innerSchema.describe(
        [innerSchema.description, ...describeLimits(tempField)].join("\n"),
      ),
    );

    if (_field.min != null) arraySchema = arraySchema.min(_field.min);
    if (_field.max != null) arraySchema = arraySchema.max(_field.max);

    return arraySchema.describe(`"${field.label}", ${fieldHints.entries}`);
  },
};

/** Leaves out a blocks field, itself or nested, without a `context` to build its block schemas. */
export function fieldToZodSchema(
  field: KirbyFieldProps,
  context?: SchemaContext,
): z.ZodType | undefined {
  const schemaBuilder = FIELD_TYPE_TO_SCHEMA[field.type];

  if (!schemaBuilder) {
    console.warn(`[Copilot] Skipping unsupported field type: ${field.type}`);
    return;
  }

  let schema = schemaBuilder(field, context);
  if (!schema) return;

  const guidance = [
    ...describeLimits(field),
    field.help && `Help: ${field.help}`,
    field.placeholder && `Placeholder: ${field.placeholder}`,
  ].filter(Boolean);

  if (guidance.length > 0) {
    schema = schema.describe([schema.description, ...guidance].join("\n"));
  }

  if (field.required === true) {
    const schemaType = schema._zod?.def?.type;

    // A required field must not come back empty, so give it a minimum unless
    // the blueprint already defined one.
    if (schemaType === "string") {
      if ((schema as z.ZodString).minLength == null) {
        schema = (schema as z.ZodString).min(1);
      }
    } else if (schemaType === "array") {
      const hasMinCheck = (
        schema as z.ZodArray<z.ZodType>
      )._zod?.def?.checks?.some(
        (check) => check._zod?.def?.check === "min_length",
      );
      if (!hasMinCheck) {
        schema = (schema as z.ZodArray<z.ZodType>).min(1);
      }
    }
  } else {
    // Optional schema properties are not supported by OpenAI.
    schema = schema.nullable();
  }

  return schema;
}

/** Describes one item of a blocks or layout field, whose schema stands without the field's own. */
export function describeItem(
  field: Partial<Pick<KirbyFieldProps, "label" | "help">>,
  hint: string,
) {
  return [
    field.label ? `In "${field.label}", ${hint}` : hint,
    field.help && `Help: ${field.help}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Names what the blueprint narrows a field to, and the options its schema
 * doesn't show. The schema takes any string for the former, and Kirby stores
 * what the field's Panel input wouldn't offer.
 */
function describeLimits(field: KirbyFieldProps): string[] {
  switch (field.type) {
    case "select":
    case "radio":
    case "toggles":
    case "checkboxes":
    case "multiselect":
    case "tags":
      return describeOptions(field as KirbyOptionsFieldProps);
    case "writer":
    case "list":
      return describeFormatting(field as FormattedFieldProps);
    default:
      return [];
  }
}

function describeOptions(field: KirbyOptionsFieldProps): string[] {
  const valuedOptions = (field.options ?? []).filter(
    ({ value }) => value != null && value !== "",
  );
  const isLabeled = valuedOptions.some(
    ({ value, text }) =>
      text != null &&
      String(text).toLowerCase() !== String(value).toLowerCase(),
  );

  // The schema of a field that takes new values has no enum to name the options.
  if (valuedOptions.length === 0 || (!isLabeled && !takesNewValues(field)))
    return [];

  const names = valuedOptions.map(({ value, text }) =>
    isLabeled ? `${value} (${text ?? value})` : value,
  );

  return [`Options: ${names.join(", ")}`];
}

function describeFormatting(field: FormattedFieldProps): string[] {
  const limits: string[] = [];
  const marks = resolveExtensions(field.marks);

  if (marks) {
    const excludedTags = Object.keys(MARK_TAGS)
      .filter((name) => !marks.includes(name))
      .map((name) => MARK_TAGS[name]);

    if (marks.length === 0) limits.push("No inline formatting.");
    else if (excludedTags.length > 0)
      limits.push(`Not allowed: ${excludedTags.join(", ")}.`);
  }

  if (field.type === "writer" && field.inline === true) return limits;

  const nodes = resolveExtensions(field.nodes);
  const lists = LIST_NODES.filter(({ name }) => !nodes || nodes.includes(name));

  if (field.type === "writer") {
    const { headings } = field;

    if ((nodes && !nodes.includes("heading")) || headings?.length === 0) {
      limits.push("No headings.");
    } else if (headings && headings.length < 6) {
      limits.push(
        `Only these headings: ${headings.map((level) => `<h${level}>`).join(", ")}.`,
      );
    }

    if (lists.length === 0) limits.push("No lists.");
  }

  if (lists.length === 1) limits.push(`Only this list type: ${lists[0]!.tag}.`);

  return limits;
}

/** Returns the names a `marks` or `nodes` prop allows, or nothing when it allows all. */
function resolveExtensions(
  prop: KirbyWriterFieldProps["marks"],
): string[] | undefined {
  if (prop == null || prop === true) return;
  if (prop === false) return [];

  const names = Array.isArray(prop)
    ? prop
    : Object.keys(prop).filter(
        (name) => prop[name as keyof typeof prop] !== false,
      );

  return names.filter((name) => name !== "clear");
}

function createNestedFieldsSchema(
  field: KirbyStructureFieldProps | KirbyObjectFieldProps,
  context?: SchemaContext,
) {
  if (typeof field.fields !== "object" || field.fields === null) return;

  const nestedContentSchema: Record<string, z.ZodType> = {};

  for (const [fieldName, subField] of Object.entries(field.fields)) {
    if (subField.disabled || subField.hidden) continue;
    if (EXCLUDED_FIELD_TYPES.has(subField.type)) continue;

    const schema = fieldToZodSchema(
      {
        ...subField,
        name: fieldName,
      },
      context,
    );
    if (schema) nestedContentSchema[fieldName] = schema;
  }

  return z.object(nestedContentSchema).strict();
}

function createTextSchema(
  field: KirbyTextFieldProps | KirbyWriterFieldProps,
  description: string,
) {
  let schema = z.string();

  if (field.minlength != null) schema = schema.min(field.minlength);
  if (field.maxlength != null) schema = schema.max(field.maxlength);

  return schema.describe(description);
}

function createNumericSchema(
  field: KirbyNumberFieldProps | KirbyRangeFieldProps,
) {
  let schema = z.number();

  if (field.min != null) schema = schema.min(field.min);
  if (field.max != null) schema = schema.max(field.max);

  return schema.describe(`"${field.label}", ${fieldHints.number}`);
}

/** Collects the option values as the text Kirby stores. */
function resolveOptionValues(field: KirbyOptionsFieldProps): string[] {
  return (field.options ?? [])
    .map((option) => (option.value == null ? "" : String(option.value)))
    .filter(Boolean);
}

/** Kirby drops a new value of a multiselect field, whatever its `accept` says. */
function takesNewValues(field: KirbyFieldProps) {
  return field.type === "tags" && "accept" in field && field.accept === "all";
}

function createSingleSelectionSchema(field: KirbyOptionsFieldProps) {
  const values = resolveOptionValues(field);

  if (values.length > 0) {
    return z
      .enum(values)
      .describe(`"${field.label}", ${fieldHints.predefinedSingleSelection}`);
  }

  return z.string().describe(`"${field.label}", ${fieldHints.singleSelection}`);
}

function createMultipleSelectionSchema(field: KirbyOptionsFieldProps) {
  const values = resolveOptionValues(field);

  if (values.length > 0 && takesNewValues(field)) {
    return z
      .array(z.string())
      .describe(`"${field.label}", ${fieldHints.openMultipleSelection}`);
  }

  if (values.length > 0) {
    return z
      .array(z.enum(values))
      .describe(`"${field.label}", ${fieldHints.predefinedMultipleSelection}`);
  }

  return z
    .array(z.string())
    .describe(`"${field.label}", ${fieldHints.multipleSelection}`);
}
