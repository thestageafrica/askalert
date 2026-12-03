import { describe, expect, it } from 'vitest';
import { findSeedCategoryBySlug, type CategoryConfig } from '@askalert/category-engine';
import { mergeBuyerCategories } from './buyer-categories';

describe('mergeBuyerCategories', () => {
  it('keeps catalog categories that the database has not published', () => {
    const slugs = mergeBuyerCategories([]).map((category) => category.slug);
    expect(slugs).toContain('tailoring');
    expect(slugs).toContain('carpentry');
    expect(slugs).toContain('security');
    expect(slugs).toContain('professional-services');
    expect(slugs).toContain('beauty-at-home');
    expect(slugs).toContain('auto-services');
    expect(slugs).toContain('tutors');
    expect(slugs).not.toContain('car-hire-with-driver');
  });

  it('does not let an old draft row hide a pilot category', () => {
    const seed = findSeedCategoryBySlug('beauty-at-home');
    expect(seed).toBeDefined();
    const stale: CategoryConfig = { ...seed!, status: 'draft' };
    const merged = mergeBuyerCategories([stale]);
    expect(merged.find((category) => category.slug === 'beauty-at-home')?.status).toBe('pilot');
  });
});
