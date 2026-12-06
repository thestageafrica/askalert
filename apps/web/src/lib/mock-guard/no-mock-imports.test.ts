import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const GUARD = path.join(REPO_ROOT, 'scripts', 'mock-guard.mjs');
const WEB_SRC = path.join(REPO_ROOT, 'apps', 'web', 'src');

function runGuard(args: string[], env: Record<string, string> = {}) {
  try {
    const stdout = execFileSync(process.execPath, [GUARD, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string };
    return {
      code: err.status ?? 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

describe('Prompt 96 mock guard', () => {
  it(
    'passes for the documented allowlist when Supabase is configured',
    () => {
      const result = runGuard(['--force'], {
        NEXT_PUBLIC_USE_SUPABASE: 'true',
        NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
      });
      expect(result.code, result.stderr || result.stdout).toBe(0);
    },
    60_000,
  );

  it(
    'fails when a production route adds a banned mock import on purpose',
    () => {
      const probe = path.join(WEB_SRC, 'lib', 'mock-guard', '_intentional-offender.ts');
      writeFileSync(
        probe,
        "import { SEED_VENDOR_LEADS } from '../vendor/mock-leads';\nexport const x = SEED_VENDOR_LEADS;\n",
        'utf8',
      );
      try {
        const result = runGuard(['--force'], {
          NEXT_PUBLIC_USE_SUPABASE: 'true',
          NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
          NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
        });
        expect(result.code).toBe(1);
        expect(`${result.stdout}${result.stderr}`).toMatch(/mock-leads|_intentional-offender/);
      } finally {
        if (existsSync(probe)) {
          unlinkSync(probe);
        }
      }
    },
    60_000,
  );

  it(
    'prove mode confirms detection',
    () => {
      const result = runGuard(['--prove']);
      expect(result.code, result.stderr || result.stdout).toBe(0);
    },
    60_000,
  );
});
