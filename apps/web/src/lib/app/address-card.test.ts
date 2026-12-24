import { describe, expect, it } from 'vitest';
import { parseAddressCard } from './address-card';

describe('visit address card', () => {
  it('reads the time and address', () => {
    const card = parseAddressCard('Visit booked\nWhen: Mon 28 Dec 2026, 10:00 AM\nAddress: 12 Admiralty Way');
    expect(card?.rows.map((r) => r.value)).toEqual(['Mon 28 Dec 2026, 10:00 AM', '12 Admiralty Way']);
  });

  it('leaves other system lines alone', () => {
    expect(parseAddressCard('The team has joined this chat.')).toBeNull();
  });
});
