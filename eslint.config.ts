import antfu from '@antfu/eslint-config'

const editorAssetMessage =
  'The editor ships in the `editor` asset, reach it through `loadEditorModule()`.'

const lazyAssetSources = [
  'src/panel/schemas/**',
  'src/panel/components/PromptEditor/editor.ts',
  'src/panel/components/PromptEditor/plugins/**',
]

const lazyAssetImports = {
  paths: [
    {
      name: 'zod',
      message: 'zod ships in the `ai` asset, reach it through `loadAIModule()`.',
      allowTypeImports: true,
    },
  ],
  patterns: [
    {
      regex: '^prosemirror-',
      message: 'ProseMirror ships in the `editor` asset, reach it through `loadEditorModule()`.',
      allowTypeImports: true,
    },
    {
      group: ['**/schemas/*'],
      message: 'The schemas ship in the `ai` asset, reach them through `loadAIModule()`.',
      allowTypeImports: true,
    },
    {
      group: ['**/PromptEditor/editor', '**/PromptEditor/plugins/*'],
      message: editorAssetMessage,
      allowTypeImports: true,
    },
  ],
}

export default antfu({
  stylistic: false,
  unocss: true,
  vue: {
    // https://github.com/antfu/eslint-config/issues/367
    sfcBlocks: {
      blocks: {
        styles: false,
      },
    },
  },
  ignores: ['**/vendor/**', 'assets/**', 'index.js'],
})
  .append({
    rules: {
      // Ignore rules clashing with Oxfmt
      'unicorn/number-literal-case': 'off',
      'vue/html-closing-bracket-newline': 'off',
      'vue/html-indent': 'off',
      'vue/html-quotes': 'off',
      'vue/html-self-closing': 'off',
      'vue/multiline-html-element-content-newline': 'off',
      'vue/singleline-html-element-content-newline': 'off',
    },
  })
  .append(
    {
      files: ['src/panel/**'],
      ignores: lazyAssetSources,
      rules: {
        'ts/no-restricted-imports': ['error', lazyAssetImports],
      },
    },
    {
      files: ['src/panel/components/PromptEditor/**'],
      ignores: lazyAssetSources,
      rules: {
        'ts/no-restricted-imports': [
          'error',
          {
            ...lazyAssetImports,
            patterns: [
              ...lazyAssetImports.patterns,
              {
                group: ['./editor', './plugins/*'],
                message: editorAssetMessage,
                allowTypeImports: true,
              },
            ],
          },
        ],
      },
    },
  )
