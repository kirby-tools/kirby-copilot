import type { AISDKModule } from "./utils/ai";

export const PLUGIN_CONTEXT_API_ROUTE = "__copilot__/context";
export const PLUGIN_BUTTON_OPTIONS_API_ROUTE = "__copilot__/button-options";
export const PLUGIN_MODEL_FIELDS_API_ROUTE = "__copilot__/model-fields";
export const PLUGIN_FIELDSETS_API_ROUTE = "__copilot__/fieldsets";
export const PLUGIN_PROXY_API_ROUTE = "__copilot__/proxy";
export const PLUGIN_AGENTS_CONSENT_API_ROUTE = "__copilot__/agents/consent";
export const PLUGIN_AGENTS_LAST_WRITE_API_ROUTE =
  "__copilot__/agents/last-write";

// The AI SDK requires an API key. The PHP proxy adds the real one.
export const PROXY_STAND_IN_API_KEY = "__KIRBY_COPILOT_PROXY__";

export const PROVIDER_AUTH_HEADERS = [
  "authorization",
  "x-api-key",
  "x-goog-api-key",
];

// Marker that opens the SSE comment line the PHP proxy appends when the
// upstream request fails after the response has started streaming.
export const PROXY_ERROR_MARKER = "__KIRBY_COPILOT_PROXY_ERROR__";

export const PROXY_UPSTREAM_HEADER = "x-copilot-upstream";

export const STORAGE_KEY_PREFIX = "kirby$copilot$";

export const LOG_LEVELS = ["error", "warn", "info", "debug"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export const DEFAULT_LOG_LEVEL: LogLevel = "warn";

export interface ProviderDefinition {
  /** AI SDK factory on the lazy-loaded module that instantiates the provider client. */
  factory: keyof AISDKModule;
  defaultCompletionModel: string;
  /**
   * Content field in the playground blueprint that holds the selected model.
   * Providers without one are deliberately not exposed in the playground.
   */
  playgroundModelField?: string;
  /** Provider options the configured ones are merged over. */
  defaultOptions?: Record<string, unknown>;
}

export const PROVIDER_REGISTRY = {
  anthropic: {
    factory: "createAnthropic",
    defaultCompletionModel: "claude-haiku-5-5",
    playgroundModelField: "anthropicmodel",
  },
  google: {
    factory: "createGoogle",
    defaultCompletionModel: "gemini-3.5-flash-lite",
    playgroundModelField: "googlemodel",
  },
  mistral: {
    factory: "createMistral",
    defaultCompletionModel: "mistral-small-latest",
    // Without it, Mistral reads the response format as a hint and answers
    // block schemas in shapes they reject.
    defaultOptions: { strictJsonSchema: true },
  },
  openai: {
    factory: "createOpenAI",
    defaultCompletionModel: "gpt-6-luna",
    playgroundModelField: "openaimodel",
  },
} as const satisfies Record<string, ProviderDefinition>;

export type ModelProvider = keyof typeof PROVIDER_REGISTRY;
export const SUPPORTED_PROVIDERS = Object.keys(
  PROVIDER_REGISTRY,
) as ModelProvider[];

export const REASONING_EFFORTS = [
  "provider-default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const DEFAULT_REASONING_EFFORT: ReasoningEffort = "medium";

export const DEFAULT_SYSTEM_PROMPT = `
You are a content assistant.

When <response_format> is provided, format your response as:
- "text": Plain text only, no formatting syntax.
- "markdown": Raw Markdown, no code fence wrappers.
- "rich-text": Use double newlines to separate paragraphs. For inline formatting, use HTML tags (<strong>, <em>, <code>, <a href="...">, etc.). Do NOT wrap paragraphs in <p> tags.

When <selection> is provided, use it as context for your response. Preserve any formatting (bold, italic, links, etc.) present in the selection unless the task explicitly requires different formatting.

When <reference_page> is provided, use it as reference material. Draw on its structure, style, or content as instructed by the user.

When <content_language> is provided, write in that language unless the prompt asks for another one.
`;

export const SUGGESTION_PREFIX_LENGTH = 4000;
export const SUGGESTION_SUFFIX_LENGTH = 500;
export const SUGGESTION_ERROR_COOLDOWN_MS = 30_000;

export const SUGGESTION_SYSTEM_PROMPT = `
You are a writing assistant providing inline autocompletions.

RULES:
- Output ONLY the continuation text, NEVER repeat input
- Keep completions brief (1-2 sentences max)
- Match the existing tone and style
- No explanations or meta-commentary

FORMAT:
- If given <prefix> and <suffix> tags, insert text that bridges them naturally
- Otherwise, continue the text directly

EXAMPLE:
Input: "The quick brown fox"
Output: " jumps over the lazy dog."
`;

/// keep-sorted
export const SUPPORTED_IMAGE_MIME_TYPES = [
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
];

/// keep-sorted
export const SUPPORTED_FILE_MIME_TYPES = [
  ...SUPPORTED_IMAGE_MIME_TYPES,
  "application/pdf",
];

export const PROMPT_FORMATTING_INSTRUCTIONS: Record<string, string> = {
  en: "IMPORTANT: Preserve all formatting (bold, italic, links, code, headings, lists, etc.) exactly as in the original.",
  de: "WICHTIG: Bewahre alle Formatierungen (fett, kursiv, Links, Code, Überschriften, Listen usw.) exakt wie im Original.",
  fr: "IMPORTANT : Conservez toutes les mises en forme (gras, italique, liens, code, titres, listes, etc.) exactement comme dans l'original.",
  nl: "BELANGRIJK: Behoud alle opmaak (vet, cursief, links, code, koppen, lijsten, enz.) exact zoals in het origineel.",
};

export const DEFAULT_PROMPT_TEMPLATES: Record<
  string,
  { label: string; prompt: string }[]
> = {
  en: [
    {
      label: "Fix Grammar & Spelling",
      prompt: `Fix all spelling and grammar errors in the given text. ${PROMPT_FORMATTING_INSTRUCTIONS.en} Only output the corrected text, nothing else.`,
    },
    {
      label: "Make Concise",
      prompt: `Make the given text more concise by removing unnecessary words while keeping the meaning intact. ${PROMPT_FORMATTING_INSTRUCTIONS.en} Only output the reduced text, nothing else.`,
    },
    {
      label: "Simplify",
      prompt: `Simplify the given text to make it easier to understand, using simpler words and shorter sentences. ${PROMPT_FORMATTING_INSTRUCTIONS.en} Only output the simplified text, nothing else.`,
    },
    {
      label: "Extend",
      prompt: `Extend the given text with more details, examples, or explanations while maintaining the same style and tone. ${PROMPT_FORMATTING_INSTRUCTIONS.en} Only output the extended text, nothing else.`,
    },
    {
      label: "Summarize",
      prompt:
        "Summarize the given text concisely while keeping the key points. Only output the summary, nothing else.",
    },
  ],
  de: [
    {
      label: "Grammatik & Rechtschreibung korrigieren",
      prompt: `Korrigiere alle Rechtschreib- und Grammatikfehler im gegebenen Text. ${PROMPT_FORMATTING_INSTRUCTIONS.de} Gib nur den korrigierten Text aus, sonst nichts.`,
    },
    {
      label: "Kürzen",
      prompt: `Mache den gegebenen Text prägnanter, indem du unnötige Wörter entfernst, aber die Bedeutung beibehältst. ${PROMPT_FORMATTING_INSTRUCTIONS.de} Gib nur den gekürzten Text aus, sonst nichts.`,
    },
    {
      label: "Vereinfachen",
      prompt: `Vereinfache den gegebenen Text, um ihn verständlicher zu machen, indem du einfachere Wörter und kürzere Sätze verwendest. ${PROMPT_FORMATTING_INSTRUCTIONS.de} Gib nur den vereinfachten Text aus, sonst nichts.`,
    },
    {
      label: "Erweitern",
      prompt: `Erweitere den gegebenen Text mit mehr Details, Beispielen oder Erklärungen, während du den gleichen Stil und Ton beibehältst. ${PROMPT_FORMATTING_INSTRUCTIONS.de} Gib nur den erweiterten Text aus, sonst nichts.`,
    },
    {
      label: "Zusammenfassen",
      prompt:
        "Fasse den gegebenen Text prägnant zusammen und behalte dabei die wichtigsten Punkte bei. Gib nur die Zusammenfassung aus, sonst nichts.",
    },
  ],
  fr: [
    {
      label: "Corriger grammaire et orthographe",
      prompt: `Corrigez toutes les erreurs d'orthographe et de grammaire dans le texte donné. ${PROMPT_FORMATTING_INSTRUCTIONS.fr} N'affichez que le texte corrigé, rien d'autre.`,
    },
    {
      label: "Rendre concis",
      prompt: `Rendez le texte donné plus concis en supprimant les mots inutiles tout en conservant le sens. ${PROMPT_FORMATTING_INSTRUCTIONS.fr} N'affichez que le texte réduit, rien d'autre.`,
    },
    {
      label: "Simplifier",
      prompt: `Simplifiez le texte donné pour le rendre plus facile à comprendre, en utilisant des mots plus simples et des phrases plus courtes. ${PROMPT_FORMATTING_INSTRUCTIONS.fr} N'affichez que le texte simplifié, rien d'autre.`,
    },
    {
      label: "Développer",
      prompt: `Développez le texte donné avec plus de détails, d'exemples ou d'explications tout en conservant le même style et le même ton. ${PROMPT_FORMATTING_INSTRUCTIONS.fr} N'affichez que le texte développé, rien d'autre.`,
    },
    {
      label: "Résumer",
      prompt:
        "Résumez le texte donné de manière concise tout en conservant les points clés. N'affichez que le résumé, rien d'autre.",
    },
  ],
  nl: [
    {
      label: "Grammatica & spelling corrigeren",
      prompt: `Corrigeer alle spelling- en grammaticafouten in de gegeven tekst. ${PROMPT_FORMATTING_INSTRUCTIONS.nl} Geef alleen de gecorrigeerde tekst weer, niets anders.`,
    },
    {
      label: "Beknopter maken",
      prompt: `Maak de gegeven tekst beknopter door onnodige woorden te verwijderen terwijl de betekenis behouden blijft. ${PROMPT_FORMATTING_INSTRUCTIONS.nl} Geef alleen de verkorte tekst weer, niets anders.`,
    },
    {
      label: "Vereenvoudigen",
      prompt: `Vereenvoudig de gegeven tekst om deze gemakkelijker te begrijpen, door eenvoudigere woorden en kortere zinnen te gebruiken. ${PROMPT_FORMATTING_INSTRUCTIONS.nl} Geef alleen de vereenvoudigde tekst weer, niets anders.`,
    },
    {
      label: "Uitbreiden",
      prompt: `Breid de gegeven tekst uit met meer details, voorbeelden of uitleg terwijl dezelfde stijl en toon behouden blijven. ${PROMPT_FORMATTING_INSTRUCTIONS.nl} Geef alleen de uitgebreide tekst weer, niets anders.`,
    },
    {
      label: "Samenvatten",
      prompt:
        "Vat de gegeven tekst beknopt samen terwijl de belangrijkste punten behouden blijven. Geef alleen de samenvatting weer, niets anders.",
    },
  ],
};

/**
 * Most options a schema lists as an enum. Past it they go into the
 * description, since Gemini refuses an enum that branches too far.
 */
export const MAX_ENUM_OPTIONS = 50;

/**
 * - UI elements without content: gap, headline, info, line
 * - Reference types the model cannot resolve: files, pages, users
 * - Fields the editor never sees: hidden
 */
export const EXCLUDED_FIELD_TYPES = new Set(
  /// keep-sorted
  ["files", "gap", "headline", "hidden", "info", "line", "pages", "users"],
);
