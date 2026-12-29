import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pages are server code until a file says 'use client'. A hook called on the server stops the production build (typecheck and unit tests do
 * not notice), so no file that a page reaches on the server may import one.
 */
const SRC = resolve(__dirname, '..');
const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
const find = (base: string) => ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => base + end).find(isFile) ?? null;
const isClient = (code: string) => /^(?:\s|\/\*[\s\S]*?\*\/|\/\/.*\n)*['"]use client['"]/.test(code);

function serverHooks(entries: string[], read: (path: string) => string, locate: (base: string) => string | null): string[] {
  const seen = new Set<string>();
  const found: string[] = [];
  const queue = [...entries];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const code = read(file);
    if (isClient(code)) continue;
    for (const [, names = '', from = ''] of code.matchAll(/(?:import|export)\s+(?!type\b)([^;'"]*?)\s*from\s*['"]([^'"]+)['"]/g)) {
      // React's own list differs (useId works on the server) and the build names those itself.
      if (from !== 'react') for (const hook of names.match(/(?<!type\s)\buse[A-Z]\w*/g) ?? []) found.push(`${file}: ${hook}`);
    }
    for (const [, from = ''] of code.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g)) {
      const next = locate(join(dirname(file), from));
      if (next && /\.tsx?$/.test(next)) queue.push(next);
    }
  }
  return found;
}

describe('hooks stay out of server code', () => {
  it('no page or layout reaches a hook before a client file', () => {
    const entries = readdirSync(join(SRC, 'app'), { recursive: true, encoding: 'utf8' })
      .filter((name) => /(?:^|[\\/])(?:page|layout|template|not-found|loading)\.tsx$/.test(name))
      .map((name) => join(SRC, 'app', name));
    expect(entries.length).toBeGreaterThan(40);
    expect(serverHooks(entries, (path) => readFileSync(path, 'utf8'), find).map((line) => relative(SRC, line))).toEqual([]);
  });

  it('finds the fault that broke the home page, also behind a lazy import', () => {
    const files: Record<string, string> = {
      '/page.tsx': "import { A } from './a';\nconst B = lazy(() => import('./b'));",
      '/a.tsx': "import { usePrices } from './prices';",
      '/b.tsx': "'use client';\nimport { usePrices } from './prices';",
      '/prices.ts': "'use client';\nexport function usePrices() {}",
    };
    const key = (path: string) => path.replaceAll('\\', '/');
    const look = () => serverHooks(['/page.tsx'], (p) => files[key(p)] ?? '', (base) => ['.ts', '.tsx'].map((e) => key(base) + e).find((p) => p in files) ?? null).map(key);
    expect(look()).toEqual(['/a.tsx: usePrices']);
    files['/a.tsx'] = `'use client';\n${files['/a.tsx']}`;
    expect(look()).toEqual([]);
  });
});
