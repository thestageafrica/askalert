import { createHash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DrawBody } from '../public/prize-draws';
import { nextLine, prizeCardSchema, ticketLine, type PrizeCard, type PublicDraw } from '../../lib/plug/prize';
import { PrizeCardView, PrizeDrawCard } from './prize-card';

vi.mock('../../lib/app/club-media', () => ({ clubImageUrl: async () => null }));

const prize: PrizeCard = prizeCardSchema.parse({
  id: 'c1', title: 'A new generator', description: 'One 3 kVA generator.', prize_type: 'PHYSICAL', value_kobo: 45000000, closes_at: '2027-02-27T23:00:00Z', ends_at: '2027-03-01T23:00:00Z', status: 'LIVE', open: true, image: null, terms_version: 2,
  agreed: true, tickets: [{ n: 12, new: false }], total: 38, cap: 3, ready: false, more: 2, can_enter: true, free_entry: false, winning_ticket: null, winner: null,
});
const show = (more: Partial<PrizeCard> = {}) => renderToStaticMarkup(<PrizeCardView prize={{ ...prize, ...more }} busy={false} problem={null} onClaim={() => undefined} onFree={() => undefined} onConfirm={() => undefined} />);
const never = /you will win|guaranteed|lucky|you won|you lost|winner|hurry|last chance/i;

describe('the prize card', () => {
  it('shows the prize, its worth, the real end date, the tickets and what is next', () => {
    const html = show();
    for (const text of ['A new generator', '450,000', '2 March 2027', 'You have 1 ticket of 38', 'Next ticket in 2 more cleared friends', 'Your ticket numbers: 12']) expect(html).toContain(text);
    expect(html).not.toMatch(never);
    expect([nextLine(1), nextLine(null), nextLine(0), ticketLine({ tickets: [], total: 0 })]).toEqual(['Next ticket in 1 more cleared friend', null, null, 'You have 0 tickets of 0']);
  });

  it('a new ticket shows its number, and never a win or a loss', () => {
    const html = show({ tickets: [{ n: 12, new: false }, { n: 40, new: true }] });
    expect(html).toContain('New ticket: number 40');
    expect(html).not.toMatch(never);
  });

  it('asks for the 18+ tick before a first ticket, and shows a free entry only when there is one', () => {
    const html = show({ ready: true, agreed: false, tickets: [], more: 0 });
    expect(html).toContain('I am 18 or older and have read the');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Get my ticket/);
    expect(html).not.toContain('free entry');
    expect(show({ free_entry: true })).toContain('Use my free entry');
    expect(show({ free_entry: true, can_enter: false })).not.toContain('Use my free entry');
    expect(html).not.toMatch(/birth/i);
  });

  it('after the draw the person whose ticket was drawn confirms with only what the prize needs', () => {
    const winner = { id: 'w1', ticket: 12, status: 'NOTIFIED' as const, claim_by: '2027-03-08T23:00:00Z', step: null };
    const item = show({ status: 'DRAWN', open: false, winning_ticket: 12, winner });
    for (const text of ['Your ticket 12 was drawn', 'Address', 'Show my first name on the public results page']) expect(item).toContain(text);
    expect(item).not.toContain('Account number');
    const bank = show({ prize_type: 'CASH', status: 'DRAWN', open: false, winning_ticket: 12, winner });
    expect(bank).toContain('Account number');
    expect(bank).not.toContain('Address');
    expect(show({ status: 'DRAWN', open: false, winning_ticket: 12, winner: { ...winner, status: 'VERIFIED', step: 'OUT_FOR_DELIVERY' } })).toContain('Out for delivery');
  });

  it('shows nothing until the server sends a draw', () => {
    expect(renderToStaticMarkup(<PrizeDrawCard mode="buyer" />)).toBe('');
  });
});

describe('the public results page', () => {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const seed = sha('a seed');
  const draw: PublicDraw = {
    id: 'c1', title: 'A new generator', prize_type: 'PHYSICAL', value_kobo: 45000000, starts_at: '2027-02-01T23:00:00Z', ends_at: '2027-03-01T23:00:00Z', closes_at: '2027-02-27T23:00:00Z', status: 'DRAWN', cancel_reason: null,
    seed_commitment: sha(seed), entries_count: 3, entries_hash: sha('1,2,5'), drand_round: 1000000, terms_version: 2, terms: 'One person gets the prize.', terms_draft: true, tickets: [1, 2, 5],
    draw: { run_at: '2027-03-02T00:30:00Z', seed, drand_value: sha('public'), reduced: false, winning_index: 1, winning_ticket: 2 }, winners: [{ ticket: 2, status: 'NOTIFIED', name: null }],
  };
  it('has every value needed to work the result out again, and marks draft terms', () => {
    const html = renderToStaticMarkup(<DrawBody draw={draw} />);
    for (const text of [draw.seed_commitment!, draw.entries_hash!, '1000000', seed, draw.draw!.drand_value!, '1,2,5', 'Ticket 2 was drawn', 'DRAFT FOR LAWYER', 'version 2']) expect(html).toContain(text);
    expect(html).not.toContain('Reduced verifiability');
  });
  it('says so when the public number was not used, when there were no tickets, and before the draw', () => {
    expect(renderToStaticMarkup(<DrawBody draw={{ ...draw, draw: { ...draw.draw!, drand_value: null, reduced: true } }} />)).toContain('Reduced verifiability');
    expect(renderToStaticMarkup(<DrawBody draw={{ ...draw, tickets: [], winners: null, draw: { ...draw.draw!, drand_value: null, winning_ticket: null, winning_index: null } }} />)).toContain('there is no winner');
    expect(renderToStaticMarkup(<DrawBody draw={{ ...draw, status: 'LIVE', draw: null, winners: null }} />)).toContain('Not drawn yet');
  });
});
