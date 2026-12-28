import nkzw from '@nkzw/oxlint-config';
import { defineConfig } from 'oxlint';
import statebloom from './packages/statebloom-lint-preset/oxlint/preset.ts';

export default defineConfig({
  // statebloom is listed after nkzw so its rule choices win over nkzw's defaults; the `rules`
  // block below still wins over both.
  extends: [nkzw, statebloom],
  ignorePatterns: [
    // The docs site is a separate npm project with its own toolchain.
    'site/**',
    // The create-statebloom scaffold templates: standalone projects the CLI copies, linted inside a
    // generated project, not here.
    'packages/create-statebloom/template/**',
    'packages/create-statebloom/template-app/**',
    // oxlint has no Svelte parser; the component is compiled and typechecked by the Svelte toolchain.
    'examples/framework-interop-conformance/src/**/*.svelte',
  ],
  overrides: [
    {
      // Compiler macros of `<script setup>`.
      files: ['**/*.vue'],
      globals: { defineProps: 'readonly' },
    },
    {
      env: {
        node: true,
      },
      files: [
        'scripts/**/*',
        'benchmarks/**/*.mjs',
        'packages/*/scripts/**',
        // Compiled CLI entry: plain JS output outside a typed tsconfig project.
        'packages/create-statebloom/bin/**',
      ],
    },
    {
      files: ['**/*.test.ts', '**/*.spec.ts'],
      rules: {
        'no-console': 'off',
      },
    },
    {
      // The count gate's page probe, and the functions it evaluates in the page.
      env: {
        browser: true,
        node: true,
      },
      files: ['benchmarks/gate/**/*.{js,mjs}'],
    },
    {
      // Classic scripts the gallery page loads as they are, outside its TypeScript build; the second is
      // added to it by the screen reader runs.
      env: {
        browser: true,
      },
      files: ['examples/gallery/public/**', 'scripts/screen-reader/page-agent.js'],
    },
    {
      env: {
        node: true,
      },
      files: ['**/*.cjs'],
      rules: {
        '@typescript-eslint/no-require-imports': 'off',
      },
    },
  ],
  rules: {
    '@typescript-eslint/array-type': 'off',
    curly: 'off',
    'import/no-namespace': 'off',
    'no-console': 'off',
    'perfectionist/sort-objects': 'off',
    'unicorn/catch-error-name': 'off',
    'unicorn/consistent-function-scoping': 'off',
    'unicorn/no-useless-spread': 'warn',
    'unicorn/prefer-string-replace-all': 'warn',
    'unicorn/prefer-top-level-await': 'off',
  },
});
