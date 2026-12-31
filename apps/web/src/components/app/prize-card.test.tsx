import { createHash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DrawBody } from '../public/prize-draws';
import { ToastProvider } from '@askalert/ui';
import { checkDraw, earnRule, milestone, nextLine, prizeCardSchema, spokenTime, ticketLine, timeLeft, type FullPrize, type PrizeCard, type PrizePage, type PublicDraw } from '../../lib/plug/prize';
import { PrizeCardView, PrizeDrawCard } from './prize-card';
import { WinnerForm } from './prize-claim';
import { PrizePageBody } from './prize-draw-view';

vi.mock('../../lib/app/club-media', () => ({ clubImageUrl: async () => null }));

const prize: PrizeCard = prizeCardSchema.parse({
  id: 'c1', title: 'A new generator', description: 'One 3 kVA generator.', prize_type: 'PHYSICAL', value_kobo: 45000000, closes_at: '2027-02-27T23:00:00Z', ends_at: '2027-03-01T23:00:00Z', status: 'LIVE', open: true, image: null, terms_version: 2,
  agreed: true, tickets: [{ n: 12, new: false }], total: 38, cap: 3, ready: false, more: 2, can_enter: true, free_entry: false, winning_ticket: null, winner: null,
});
const NOW = Date.parse('2027-02-20T10:00:00Z');
const full: FullPrize = { ...prize, per: 5, min_job_kobo: 0, drand_value: null };
const page = (more: Partial<FullPrize> | null = {}, rest: Partial<PrizePage> = {}): PrizePage => ({ on: true, now: '2027-02-20T10:00:00Z', prize: more && { ...full, ...more }, upcoming: null, past: [], ...rest });
const nothing = () => undefined;
const view = (p: PrizePage, now = NOW) => renderToStaticMarkup(<ToastProvider><PrizePageBody page={p} mode="buyer" now={now} still={false} onClaim={nothing} onFree={nothing} onReload={nothing} /></ToastProvider>);
const show = (more: Partial<FullPrize> = {}) => view(page(more));
const never = /you will win|guaranteed|lucky|you won|you lost|hurry|last chance|so close|almost/i;

describe('the Prize Draw page', () => {
  it('shows the prize, its worth, the clock, the draw time in Lagos and the tickets as a list', () => {
    const html = show();
    for (const text of ['A new generator', '450,000', '2 March 2027', 'Open', 'No. 12', '2 more friends to go for your next ticket', '1 ticket for every 5 friends who join and finish a first paid job', 'Tickets lock in 7 days, 13 hours, 0 minutes']) expect(html).toContain(text);
    expect(html).toMatch(/<ul aria-label="Your ticket numbers"/);
    expect(html).not.toMatch(never);
    expect([nextLine(1), nextLine(null), nextLine(0), ticketLine(0), ticketLine(1, 'had')]).toEqual(['1 more friend to go for your next ticket', null, null, 'You have no tickets', 'You had 1 ticket']);
    expect(earnRule({ per: 1, min_job_kobo: 500_000 })).toBe('1 ticket for every friend who joins and finishes a first paid job of at least ₦5,000');
  });

  it('the clock goes to the opening, then the lock, then the draw, then stops', () => {
    const upcoming = { title: 'X', value_kobo: 1, starts_at: '2027-03-01T00:00:00Z', ends_at: '2027-04-01T00:00:00Z' };
    expect(milestone(page(null, { upcoming }), NOW)).toEqual({ say: 'Opens in', at: upcoming.starts_at });
    expect(milestone(page(), NOW)?.at).toBe(prize.closes_at);
    expect(milestone(page({ open: false }), NOW)?.at).toBe(prize.ends_at);
    expect(milestone(page({ open: false }), Date.parse(prize.ends_at))).toBeNull();
    expect(milestone(page({ open: false, status: 'DRAWN', winning_ticket: 1 }), NOW)).toBeNull();
    expect(timeLeft('2027-02-21T11:01:05Z', NOW)).toEqual({ days: 1, hours: 1, min: 1, sec: 5 });
    expect(spokenTime({ days: 0, hours: 1, min: 0 })).toBe('1 hour, 0 minutes');
    expect(view(page(null, { upcoming }))).toContain('No tickets yet. The draw opens on');
  });

  it('shows six tickets and a way to see all of them', () => {
    const html = show({ tickets: Array.from({ length: 9 }, (_, i) => ({ n: i + 1, new: false })), cap: 10 });
    expect(html).toContain('Show all 9');
    expect(html).not.toContain('No. 7');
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

  it('only the person whose ticket was drawn sees the claim, and only while there is time', () => {
    const winner = { id: 'w1', ticket: 12, status: 'NOTIFIED' as const, claim_by: '2027-03-08T23:00:00Z', step: null };
    const drawn = { status: 'DRAWN', open: false, more: null, winning_ticket: 12 };
    expect(show({ ...drawn, winner })).toMatch(/You won.*Ticket 12 was drawn.*Claim my prize/);
    const lost = show({ ...drawn, winning_ticket: 9 });
    expect(lost).toContain('You had 1 ticket. Better luck next time.');
    expect(lost).not.toMatch(/Claim|you won/i);
    const late = view(page({ ...drawn, winner }), Date.parse('2027-03-09T00:00:00Z'));
    expect(late).toContain('The time to claim is over');
    expect(late).not.toContain('Claim my prize');
    expect(show({ ...drawn, winner: { ...winner, status: 'VERIFIED', step: 'OUT_FOR_DELIVERY' } })).toContain('Out for delivery');
  });

  it('asks a winner only for what the prize needs, and says the details are private', () => {
    const form = (prize_type: PrizeCard['prize_type']) => renderToStaticMarkup(<WinnerForm prize={{ prize_type }} busy={false} onSend={nothing} />);
    for (const text of ['Address', 'Show my first name on the public results page', 'Your details are private']) expect(form('PHYSICAL')).toContain(text);
    expect(form('PHYSICAL')).not.toContain('Account number');
    expect(form('CASH')).toContain('Account number');
    expect(form('CASH')).not.toContain('Address');
  });

  it('a past winner has a name only when the server gives one', () => {
    const past = [{ id: 'a', title: 'A phone', drawn_at: '2026-12-15T10:00:00Z', ticket: 42, name: 'Ada' }, { id: 'b', title: 'A blender', drawn_at: '2026-11-15T10:00:00Z', ticket: 7, name: null }];
    const html = view(page(null, { past }));
    for (const text of ['Ada: A phone', 'Winner 2: A blender', 'Ticket 42 · 15 December 2026', '/prize-draw?id=a']) expect(html).toContain(text);
  });

  it('the card on Plug Track opens the page, and says so when there is a prize to claim', () => {
    const small = (more: Partial<PrizeCard>) => renderToStaticMarkup(<PrizeCardView prize={{ ...prize, ...more }} mode="buyer" now={NOW} />);
    expect(small({ tickets: [{ n: 40, new: true }] })).toMatch(/New ticket: number 40.*\/app\/prize-draw\//);
    expect(small({ status: 'DRAWN', winning_ticket: 12, winner: { id: 'w1', ticket: 12, status: 'NOTIFIED', claim_by: '2027-03-08T23:00:00Z', step: null } })).toContain('Claim my prize');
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
  it('works the result out again on the phone, and catches a changed seed, list or ticket', async () => {
    const hash = sha('1,2,5');
    const value = sha('public');
    const place = Number(BigInt(`0x${sha(seed + hash + value)}`) % 3n);
    const good = { ...draw, draw: { ...draw.draw!, winning_ticket: [1, 2, 5][place]! } };
    const oks = async (d: PublicDraw) => (await checkDraw(d)).map((r) => r.ok);
    expect(await oks(good)).toEqual([true, true, true]);
    expect(await oks({ ...good, tickets: [1, 2, 6] })).toEqual([true, false, expect.any(Boolean)]);
    expect((await oks({ ...good, draw: { ...good.draw, seed: 'other' } }))[0]).toBe(false);
    expect((await oks({ ...good, draw: { ...good.draw, winning_ticket: 99 } }))[2]).toBe(false);
    expect(await oks({ ...draw, draw: null })).toEqual([]);
  });
});
