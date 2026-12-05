import { afterEach, describe, expect, it } from 'vitest';
import {
  listBuiltInCatalogSeeds,
  setActiveCatalog,
  type CatalogCategorySeed,
} from '@askalert/catalog';
import { startCapture } from './machine';
import type { CaptureOutbound } from './types';
import { WHATSAPP_CAPTURE_LIMITS } from './whatsapp-limits';

/** The first WhatsApp message asks for a category. Returns its list, or fails the test. */
function categoryList(): Extract<CaptureOutbound, { kind: 'list' }> {
  const list = startCapture().outbound.find((message) => message.kind === 'list');
  if (!list || list.kind !== 'list') throw new Error('expected a category list');
  return list;
}

function seedWith(base: CatalogCategorySeed, slug: string, name: string, status: CatalogCategorySeed['status']) {
  return { ...base, category_slug: slug, category_name: name, status };
}

afterEach(() => {
  setActiveCatalog(null);
});

describe('WhatsApp category list comes from the live snapshot', () => {
  it('offers only live categories, with the published name', () => {
    const [base] = listBuiltInCatalogSeeds();
    if (!base) throw new Error('built-in seed is empty');
    setActiveCatalog({
      version: 7,
      seeds: [
        seedWith(base, 'cat-live', 'Renamed live service', 'live'),
        seedWith(base, 'cat-pilot', 'Pilot service', 'pilot'),
        seedWith(base, 'cat-paused', 'Paused service', 'paused'),
        seedWith(base, 'cat-draft', 'Draft service', 'draft'),
        seedWith(base, 'cat-archived', 'Archived service', 'archived'),
      ],
    });

    expect(categoryList().rows.map((row) => row.title)).toEqual(['Renamed live service']);
  });

  it('shows no category rows when only drafts are published', () => {
    const [base] = listBuiltInCatalogSeeds();
    if (!base) throw new Error('built-in seed is empty');
    setActiveCatalog({ version: 8, seeds: [seedWith(base, 'only-draft', 'Only draft', 'draft')] });

    const categoryRows = startCapture().outbound.flatMap((message) =>
      message.kind === 'list' ? message.rows.map((row) => row.title) : [],
    );
    expect(categoryRows).toEqual([]);
  });

  it('pages the live categories with More when they do not fit on one page', () => {
    const [base] = listBuiltInCatalogSeeds();
    if (!base) throw new Error('built-in seed is empty');
    const count = WHATSAPP_CAPTURE_LIMITS.listRowsPerPage + 2;
    const seeds = Array.from({ length: count }, (_, index) =>
      seedWith(base, `bulk-${index}`, `Bulk ${index}`, 'live'),
    );
    setActiveCatalog({ version: 9, seeds });

    const first = categoryList();
    expect(first.hasMore).toBe(true);
    expect(first.rows).toHaveLength(WHATSAPP_CAPTURE_LIMITS.listRowsPerPage + 1);
    expect(first.rows.at(-1)?.title).toBe('More');
    expect(first.rows.slice(0, -1).map((row) => row.title)).toEqual(
      Array.from({ length: WHATSAPP_CAPTURE_LIMITS.listRowsPerPage }, (_, index) => `Bulk ${index}`),
    );
  });
});
