import { describe, expect, it } from 'vitest';
import { arrange, areaText, boardState, boardWords, checkedLabel, matchScore, ratingText, replyText, vendorCardSchema, type VendorCardData } from './vendor-cards';

const card = (id: string, part: Partial<VendorCardData> = {}): VendorCardData => ({
  vendor_id: id, name: id, avatar_url: null, checked: { identity: false, business: false }, rating: { count: 0, stars: null, average: null, is_new: true },
  jobs_done: 0, areas: [], reply_minutes: null, open_today: false, pitch: null, work_photos: 0, work_cover: null, saved: false, shortlisted: false, ...part,
});
const rated = (average: number, count = 8) => ({ count, stars: average, average, is_new: false });
const quotes = [{ id: 'q1', vendorId: 'a', priceMinor: 300 }, { id: 'q2', vendorId: 'b', priceMinor: 100 }, { id: 'q3', vendorId: 'c', priceMinor: 200 }];
const cards = new Map([card('a', { rating: rated(4.8), reply_minutes: 90 }), card('b', { work_photos: 4, open_today: true, reply_minutes: 5 }), card('c', { rating: rated(3.2), shortlisted: true })].map((c) => [c.vendor_id, c]));
const ids = (...args: Parameters<typeof arrange>) => arrange(...args).map((q) => q.id);

describe('how a card reads', () => {
  it('never shows an average below the minimum count', () => {
    expect(ratingText({ count: 2, stars: 5, average: null, is_new: true })).toBe('New on AskAlert (2 ratings)');
    expect(ratingText({ count: 0, stars: null, average: null, is_new: true })).toBe('New on AskAlert');
    expect(ratingText(rated(4.6))).toBe('4.6 (8 ratings)');
  });
  it('claims only what was checked', () => {
    expect(checkedLabel(card('a'))).toBeNull();
    expect(checkedLabel(card('a', { checked: { identity: true, business: false } }))).toBe('ID checked');
    expect(checkedLabel(card('a', { checked: { identity: false, business: true } }))).toBe('Business checked');
  });
  it('says the reply time and the area plainly', () => {
    expect([replyText(null), replyText(12), replyText(60), replyText(3000)]).toEqual([null, 'Usually replies in 12 min', 'Usually replies in 1 hour', 'Usually replies in a day or more']);
    expect(areaText(card('a', { in_area: true, area_name: 'Lekki Phase 1' }))).toBe('Works in Lekki Phase 1');
  });
  it('a card without the request fields still reads, for saved vendors', () => {
    const { saved, shortlisted, ...rest } = card('a');
    expect(vendorCardSchema.parse(rest)).toMatchObject({ saved, shortlisted });
  });
});

describe('order and filters', () => {
  it('sorts each way', () => {
    expect(ids(quotes, cards, 'price_low', new Set())).toEqual(['q2', 'q3', 'q1']);
    expect(ids(quotes, cards, 'price_high', new Set())).toEqual(['q1', 'q3', 'q2']);
    expect(ids(quotes, cards, 'rating', new Set())).toEqual(['q1', 'q3', 'q2']);
    expect(ids(quotes, cards, 'reply', new Set())).toEqual(['q2', 'q1', 'q3']);
  });
  it('best match does not move when prices change', () => {
    const dearer = quotes.map((q) => ({ ...q, priceMinor: 1000 - q.priceMinor }));
    expect(ids(dearer, cards, 'best', new Set())).toEqual(ids(quotes, cards, 'best', new Set()));
    expect(matchScore(card('x', { rating: rated(5) }))).toBeGreaterThan(matchScore(card('y')));
  });
  it('filters, and a vendor with no card is not claimed to pass one', () => {
    expect(ids(quotes, cards, 'best', new Set(['rated']))).toEqual(['q1']);
    expect(ids(quotes, cards, 'best', new Set(['work', 'today']))).toEqual(['q2']);
    expect(ids(quotes, cards, 'best', new Set(['shortlist']))).toEqual(['q3']);
    expect(ids(quotes, new Map(), 'best', new Set(['work']))).toEqual([]);
  });
});

describe('where the request stands', () => {
  const b = (asked: number, answered: number, lifecycle = 'MATCHING') => ({ asked, answered, lifecycle });
  it('names each state', () => {
    expect(boardState(null, 0)).toBe('searching');
    expect(boardState(b(0, 0), 0)).toBe('searching');
    expect(boardState(b(5, 3), 0)).toBe('waiting');
    expect(boardState(b(5, 5), 0)).toBe('none');
    expect(boardState(b(0, 0, 'NEEDS_ADMIN'), 0)).toBe('none');
    expect(boardState(b(5, 2), 1)).toBe('first');
    expect(boardState(b(5, 3), 2)).toBe('some');
    expect(boardState(b(5, 5), 3)).toBe('all');
    expect(boardState(b(5, 5, 'EXPIRED'), 3)).toBe('expired');
  });
  it('counts vendors without naming them', () => {
    expect(boardWords('waiting', b(5, 3)).title).toBe('3 of 5 vendors have answered');
    expect(boardWords('first', b(5, 2)).body).toBe('2 of 5 vendors have answered. You can choose now or wait for more.');
  });
});
