import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', '..');
const APP = join(SRC, 'app');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Every page the web app really has, as a path such as /app/request/open. */
function routes(): string[] {
  return walk(APP)
    .filter((p) => p.endsWith(`${sep}page.tsx`))
    .map((p) => '/' + relative(APP, join(p, '..')).split(sep).join('/'));
}

describe('in-app links point at real pages', () => {
  it('every literal /app/... and /vendor/... link in the web code exists', () => {
    const pages = routes();
    const patterns = pages.map((r) => new RegExp('^' + r.replace(/\[[^\]]+\]/g, '[^/]+') + '/?$'));
    const known = (path: string) => patterns.some((re) => re.test(path));
    const bad: string[] = [];
    for (const file of walk(SRC)) {
      if (!/\.(tsx?)$/.test(file) || /\.test\.|sw\.ts$/.test(file)) continue;
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/['"`](\/(?:app|vendor)\/[A-Za-z0-9_\-/]*)(?:\?[^'"`]*)?['"`]/g)) {
        const path = (m[1] ?? '').replace(/\/$/, '');
        // A link that stops at a folder and has an id added later (e.g. '/app/chat/') is fine
        // when some page lives below it.
        const parentOfPage = pages.some((r) => r.startsWith(path + '/'));
        if (!known(path) && !parentOfPage) bad.push(`${relative(SRC, file)}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
