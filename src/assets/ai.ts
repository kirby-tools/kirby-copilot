import { array, object } from 'zod'

// Named exports keep what the Panel never calls out of the asset.
export { createSchemaContext, generateKirbyBlocksSchema } from '../panel/schemas/blocks'
export { fieldToZodSchema } from '../panel/schemas/fields'
export { toReferencedJsonSchema } from '../panel/schemas/json-schema'
export { generateKirbyLayoutsSchema } from '../panel/schemas/layouts'
export { createAnthropic } from '@ai-sdk/anthropic'
export { createGoogle } from '@ai-sdk/google'
export { createMistral } from '@ai-sdk/mistral'
export { createOpenAI } from '@ai-sdk/openai'
export { AISDKError, Output, smoothStream, streamText, wrapLanguageModel } from 'ai'

// The zod namespace would pull every locale into the asset.
export const z = { array, object }
