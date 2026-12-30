import { describe, expect, it } from 'vitest';
import { menuCount, menuCountsSchema, menuCountWords } from './menu-counts';

const counts = menuCountsSchema.parse({ waiting: { '/vendors': 3, '/plug': 0 }, fresh: { '/requests': 2 }, disputes: { inbox: 1 } });

describe('menu counts', () => {
  it('says "waiting" for work and "new" for a page that only lists new things', () => {
    expect([menuCount(counts, '/vendors'), menuCountWords(counts, '/vendors')]).toEqual([3, '3 waiting']);
    expect([menuCount(counts, '/requests'), menuCountWords(counts, '/requests')]).toEqual([2, '2 new']);
  });
  it('says nothing at zero or for a page without a count', () => {
    expect(menuCountWords(counts, '/plug')).toBe('');
    expect(menuCountWords(counts, '/settings')).toBe('');
  });
});
