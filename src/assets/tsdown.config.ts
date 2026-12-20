import type { UserConfig } from 'tsdown/config'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { defineConfig } from 'tsdown/config'

const rootDir = path.resolve(import.meta.dirname, '../..')

/** Bundled Panel source must not pull in `vue` or `kirbyuse`, or it gets a second copy of the Panel's state. */
const bundledPackages: Record<string, (string | RegExp)[]> = {
  'ai.ts': [
    'ai',
    /^@ai-sdk\//,
    '@vercel/oidc',
    '@workflow/serde',
    'eventsource-parser',
    'utilful',
    'zod',
  ],
  'editor.ts': [/^prosemirror-/, 'orderedmap', 'rope-sequence', 'utilful', 'w3c-keyname'],
}

const entries = fs
  .readdirSync(import.meta.dirname)
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.config.ts'))

export default defineConfig(
  entries.map(
    (entry) =>
      ({
        entry,
        outDir: `${rootDir}/assets`,
        outputOptions: {
          codeSplitting: false,
        },
        deps: {
          onlyBundle: bundledPackages[entry],
        },
        platform: 'browser',
        minify: true,
      }) satisfies UserConfig,
  ),
)
