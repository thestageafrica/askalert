import { describe, expect, it } from 'vitest';
import { localQuoteCard } from './quote-card';
import type { Quote } from './types';

const quote = (breakdown: Record<string, unknown>): Quote => ({
  id: 'q1', vendorAlias: 'Vendor', verified: true, priceMinor: 14500000, availability: 'Tomorrow', rating: null, reason: '',
  breakdown,
});

describe('the buyer card shows the terms the vendor typed', () => {
  it('carries conditions, materials, transport and the start time from the breakdown, before the server card loads', () => {
    const card = localQuoteCard(quote({
      conditions: 'materials included, transport not, workmanship not, can start tomorrow',
      includesMaterials: true, includesTransport: false, earliestAvailability: 'tomorrow',
    }));
    expect(card.conditions).toBe('materials included, transport not, workmanship not, can start tomorrow');
    expect(card.includes_materials).toBe(true);
    expect(card.includes_transport).toBe(false);
    expect(card.earliest_availability).toBe('tomorrow');
  });

  it('an old quote with no terms shows none', () => {
    const card = localQuoteCard(quote({}));
    expect(card.conditions).toBeNull();
    expect(card.price_text).toMatch(/^Fixed price ₦145,000/);
  });
});
