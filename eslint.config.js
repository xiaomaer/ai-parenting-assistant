import stylistic from '@stylistic/eslint-plugin';
import tsParser from '@typescript-eslint/parser';

const initializedFunction =
  'VariableDeclarator[init.type=/^(ArrowFunctionExpression|FunctionExpression)$/]';
const functionVariable = `VariableDeclaration:has(> ${initializedFunction})`;

const functionDeclarations = [
  'function',
  {
    selector:
      ':matches(ExportNamedDeclaration, ExportDefaultDeclaration)[declaration.type="FunctionDeclaration"]',
  },
  {
    selector: functionVariable,
  },
  {
    selector: `ExportNamedDeclaration:has(> ${functionVariable})`,
  },
];

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/.vite/**',
      '.agents/**',
      '.codex/**',
      '_docs/**',
      'docs/**',
      'openspec/**',
      'knowledge/**',
      'apps/backend/src/db/migrations/**',
    ],
  },
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { '@stylistic': stylistic },
    rules: {
      '@stylistic/padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: '*', next: functionDeclarations },
        { blankLine: 'always', prev: functionDeclarations, next: '*' },
      ],
      '@stylistic/lines-between-class-members': [
        'error',
        {
          enforce: [
            { blankLine: 'always', prev: '*', next: 'method' },
            { blankLine: 'always', prev: 'method', next: '*' },
          ],
        },
      ],
    },
  },
];
