import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';
import baseConfig from '@askalert/config/eslint.base.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

/** @type {import('eslint').Linter.Config[]} */
const config = [
  ...baseConfig,
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    // Prompt 96: production routes must not import marketplace mock seeds when Supabase is live.
    // Temporary overrides below match the LOOP_STATUS allowlist until Prompts 97–104 clear them.
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/mock-leads', '**/mock-leads.*'],
              message:
                'Mock leads are banned in production routes (Prompt 96). Use vendor_list_leads. See .docs/LOOP_STATUS.md.',
            },
            {
              group: ['**/lib/app/mock-data', '**/lib/app/mock-data.*', '**/app/mock-data', '**/app/mock-data.*'],
              message:
                'mock-data seeds are banned in production routes (Prompt 96). Use the conversation hub. See .docs/LOOP_STATUS.md.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'src/lib/vendor/mock-leads.ts',
      'src/lib/app/mock-data.ts',
      'src/components/landing/protect-slider.tsx',
      'src/lib/mock-guard/**',
      'src/**/*.{test,spec}.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': 'off',
    },
  },
];

export default config;
