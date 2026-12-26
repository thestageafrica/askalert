import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { keepText, readKeptText } from './kept-text';

const apps = join(__dirname, '..', '..', '..', 'apps');
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : [],
  );

describe('search text stays out of addresses', () => {
  it('is kept per box and forgotten when cleared', () => {
    keepText('a', 'Ada Obi');
    expect([readKeptText('a'), readKeptText('b')]).toEqual(['Ada Obi', '']);
    keepText('a', '');
    expect(readKeptText('a')).toBe('');
  });

  it('neither app writes or reads a search parameter in the address', () => {
    const offenders = ['web', 'admin']
      .flatMap((app) => sources(join(apps, app, 'src')))
      .filter((file) => /[?&](q|search)=|\.(get|set)\(\s*['"](q|search)['"]|useUrlFilter\(\s*['"](q|search)['"]/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
