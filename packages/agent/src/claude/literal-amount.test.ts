import { describe, expect, it } from 'vitest';
import { amountsMentioned, requireLiteralAmount } from './guard';
import { answerVendorLiaison } from '../roles/vendor-liaison';

describe('an amount must appear literally in the source text', () => {
  it('accepts a figure as written', () => {
    for (const [n, text] of [[70_000, 'the work is 70k'], [85_000, 'My price is ₦85,000'], [85_000, '85000 naira'], [1_200_000, 'it is ₦1.2m']] as const) {
      expect(requireLiteralAmount(n, text), text).toEqual({ ok: true });
    }
  });
  it('sends a computed total to a person', () => {
    const msg = 'Transport 10k extra, the work itself is 70k';
    expect(requireLiteralAmount(80_000, msg)).toEqual({ ok: false, route: 'person', reason: 'amount_not_in_text' }); // 10k + 70k
    expect(requireLiteralAmount(70_000, msg)).toEqual({ ok: true });
    expect(requireLiteralAmount(10_000, msg)).toEqual({ ok: true });
  });
  it('sends sums, halves, conversions and invented figures to a person', () => {
    expect(requireLiteralAmount(120_000, 'Materials ₦50,000 and labour ₦70,000').ok).toBe(false);
    expect(requireLiteralAmount(42_500, 'it is ₦85,000, half now').ok).toBe(false);
    expect(requireLiteralAmount(1_500_000, '$1000 for the job').ok).toBe(false);
    expect(requireLiteralAmount(90_000, 'around 90 or so').ok).toBe(false);
  });
  it('treats no amount, zero, NaN and a missing figure as no amount', () => {
    for (const n of [null, undefined, 0, -5, Number.NaN]) expect(requireLiteralAmount(n, 'it is ₦85,000')).toEqual({ ok: false, route: 'person', reason: 'no_amount' });
  });
  it('does not read a date or reference as the amount', () => {
    expect(requireLiteralAmount(2027, 'start 2027-03').ok).toBe(false);
    expect(requireLiteralAmount(12_345, 'order ref ORD-12345').ok).toBe(false);
  });
  it('the vendor liaison confirms with the vendor instead of using a figure that is not in the message', () => {
    const ok = answerVendorLiaison('My price is ₦85,000', { summary: null, areaSlug: null, categorySlug: null });
    expect(ok.parsedQuote?.amountMinor).toBe(8_500_000);
  });
});

describe('year and month are never money', () => {
  it('reads 2027-03 and 03/2027 as dates', () => {
    expect(amountsMentioned('start 2027-03')).toEqual([]);
    expect(amountsMentioned('from 03/2027')).toEqual([]);
    expect(amountsMentioned('2027-03-01')).toEqual([]);
    expect(amountsMentioned('2027.03')).toEqual([]);
  });
  it('does not loosen anything else: a bare year and a hyphenated figure are read as before', () => {
    expect(amountsMentioned('budget 2027')).toEqual([2027]);
    expect(amountsMentioned('1500-2000 per day')).toEqual([1500, 2000]);
    expect(amountsMentioned('2020-2025')).toEqual([2020, 2025]);
    expect(amountsMentioned('₦85,000 by 2027-03')).toEqual([85_000]);
  });
});

describe('a credit of 0 is a given fact', () => {
  it('"₦0 credit" passes when 0 is given, and a made-up credit still fails', async () => {
    const { checkModelText } = await import('./guard');
    expect(checkModelText('Vendor F, ₦55,000, ₦0 credit', [55_000]).ok).toBe(false); // before: the given list left out 0
    expect(checkModelText('Vendor F, ₦55,000, ₦0 credit', [55_000, 0]).ok).toBe(true); // after
    expect(checkModelText('Vendor F, ₦55,000, ₦5,000 credit', [55_000, 0]).ok).toBe(false);
  });
});
