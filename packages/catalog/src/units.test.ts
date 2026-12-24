import { afterEach, describe, expect, it } from 'vitest';
import { setActiveCatalog } from './active-catalog';
import { listBuiltInCatalogSeeds } from './seeds';
import { quantityPhrase, quantityQuestion, quantityRules } from './units';

afterEach(() => setActiveCatalog(null));

const all = listBuiltInCatalogSeeds().flatMap((c) => c.services.map((s) => [c.category_slug, s] as const));

describe('unit words', () => {
  it.each(all)('%s: %o is asked with its own word, or not asked', (category, service) => {
    const question = quantityQuestion(category, service.slug, service.name);
    expect(service.quantity_mode).toBeDefined();
    if (service.quantity_mode === 'none') return;
    expect(question.startsWith(`How many ${service.unit_plural} for ${service.name}?`)).toBe(true);
    expect(question).not.toMatch(/band hint/i);
  });

  it('says the suggested range, and only a real range', () => {
    expect(quantityQuestion('home-care', 'ac-servicing', 'AC servicing')).toBe(
      'How many units for AC servicing? Most people choose 1 to 10.',
    );
    expect(quantityQuestion('nowhere', 'nothing', 'Thing')).toBe('How many do you need for Thing?');
  });

  it('shows the quantity with its word', () => {
    expect(quantityPhrase('home-care', 'ac-servicing', 3)).toBe('3 units of AC servicing');
    expect(quantityPhrase('home-care', 'ac-servicing', 1)).toBe('1 unit of AC servicing');
    expect(quantityPhrase('home-care', 'plumbing', 1)).toBe('Plumbing');
    expect(quantityPhrase('nowhere', 'nothing', 2, 'Thing')).toBe('Thing × 2');
  });

  it('uses the built-in words for a catalog published before them, and the category default for a new service', () => {
    const home = listBuiltInCatalogSeeds().find((c) => c.category_slug === 'home-care')!;
    const strip = <T extends object>(row: T) =>
      ({ ...row, quantity_mode: undefined, unit_singular: undefined, unit_plural: undefined }) as T;
    const ac = home.services.find((s) => s.slug === 'ac-servicing')!;
    setActiveCatalog({
      version: 9,
      seeds: [{ ...strip(home), services: [strip(ac), { ...strip(ac), slug: 'brand-new', name: 'Brand new' }] }],
    });
    expect(quantityRules('home-care', 'ac-servicing').plural).toBe('units');
    expect(quantityRules('home-care', 'brand-new').plural).toBe('units');
  });
});
