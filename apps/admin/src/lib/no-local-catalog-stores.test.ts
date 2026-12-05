import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Prompt 80: the catalog, geography and areas live in the database. No app may keep its own
 * copy in the browser. The one allowed reader is the one-time import in `legacy-drafts.ts`.
 */

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SCANNED_ROOTS = ['apps/admin/src', 'apps/web/src', 'packages'];
const SELF = 'apps/admin/src/lib/no-local-catalog-stores.test.ts';
const LEGACY_READER = 'apps/admin/src/lib/legacy-drafts.ts';

const RETIRED_KEYS = ['askalert.admin.catalog', 'askalert.admin.geo', 'askalert.admin.areas'];
const RETIRED_MODULES = [
  'areas-admin-store',
  'use-service-areas',
  'blank-category',
  'category-editor',
  'catalog-explorer',
  'geography-explorer',
  'areas-manager-panel',
];
const CATALOG_OR_GEO_FILE = /(catalog|geo|areas|categor)/i;

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.next' || entry === 'out') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...sourceFiles(full));
    } else if (/\.(ts|tsx|mjs|js)$/.test(entry) && !/\.d\.ts$/.test(entry)) {
      found.push(full);
    }
  }
  return found;
}

function repoPath(file: string): string {
  return relative(REPO_ROOT, file).split(sep).join('/');
}

const files = SCANNED_ROOTS.flatMap((root) => sourceFiles(join(REPO_ROOT, root))).filter(
  (file) => repoPath(file) !== SELF,
);

describe('catalog and geography live in the database', () => {
  it('no app or package reads a retired browser store key', () => {
    const offenders = files.filter((file) => repoPath(file) !== LEGACY_READER).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return RETIRED_KEYS.filter((key) => text.includes(key)).map((key) => `${repoPath(file)} uses ${key}`);
    });
    expect(offenders).toEqual([]);
  }, 30_000);

  it('no app imports a removed localStorage store or editor', () => {
    const offenders = files.flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return RETIRED_MODULES.filter((name) => new RegExp(`from\\s+['"][^'"]*${name}['"]`).test(text)).map(
        (name) => `${repoPath(file)} imports ${name}`,
      );
    });
    expect(offenders).toEqual([]);
  });

  it('catalog and geography admin files never touch localStorage', () => {
    const offenders = files
      .filter((file) => repoPath(file).startsWith('apps/admin/src/') && CATALOG_OR_GEO_FILE.test(repoPath(file)))
      .filter((file) => repoPath(file) !== LEGACY_READER)
      .filter((file) => readFileSync(file, 'utf8').includes('localStorage'))
      .map(repoPath);
    expect(offenders).toEqual([]);
  });

  it('only the legacy reader touches the old admin draft keys', () => {
    const legacyKeys = ['askalert.admin.catalog.draft.v2', 'askalert.admin.geo.draft.v1'];
    const offenders = files
      .filter((file) => repoPath(file) !== LEGACY_READER)
      .filter((file) => legacyKeys.some((key) => readFileSync(file, 'utf8').includes(key)))
      .map(repoPath);
    expect(offenders).toEqual([]);
  });
});
