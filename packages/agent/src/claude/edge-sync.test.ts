import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..', '..');
const shared = join(root, 'supabase', 'functions', '_shared');
const srcDir = join(__dirname);

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('Edge Function shared code', () => {
  it('every relative import in supabase/functions/_shared has a file extension (Deno needs it)', () => {
    const bad: string[] = [];
    const re = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\1/g;
    for (const file of tsFiles(shared)) {
      for (const m of readFileSync(file, 'utf8').matchAll(re)) {
        if (!/\.(ts|js|mjs|json)$/.test(m[2] ?? '')) bad.push(`${file.slice(root.length + 1)}: ${m[2]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('every non-test file in packages/agent/src/claude has a synced copy (run node scripts/sync-claude-client.mjs)', () => {
    const sources = readdirSync(srcDir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const copies = new Set(readdirSync(join(shared, 'claude')));
    expect(sources.filter((f) => !copies.has(f))).toEqual([]);
  });

  it('the synced copies match their sources apart from the header and the .ts extensions', () => {
    const sources = readdirSync(srcDir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const norm = (t: string) => t.replace(/\r\n/g, '\n').replace(/^\/\/ GENERATED[^\n]*\n/, '').replace(/(from\s+['"]\.{1,2}\/[^'"]+?)\.ts(['"])/g, '$1$2');
    const stale = sources.filter((f) => norm(readFileSync(join(shared, 'claude', f), 'utf8')) !== norm(readFileSync(join(srcDir, f), 'utf8')));
    expect(stale).toEqual([]);
  });
});
