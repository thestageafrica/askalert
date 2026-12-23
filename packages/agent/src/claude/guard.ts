import { hasContactDetail } from './mask';
import { findAmounts } from './money-read';

export type OutputCheck = { ok: true } | { ok: false; reason: 'contact_detail' | 'link' | 'unknown_number' };

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|ng|net|org|io|co)\b/i;

// Amounts that say they are money.
const MONEY_WITH_SIGN = /(?:₦|ngn\s?|\bn(?=\d))\s?(\d[\d,]*(?:\.\d+)?)(?:\s?(k|m)\b)?/gi;
const MONEY_WITH_WORD = /(\d[\d,]*(?:\.\d+)?)(?:\s?(k|m)\b)?\s?naira/gi;
/** "45k". Only k counts without a sign: "5m" may be five metres, and "5km" or "10kg" are not matched. */
const MONEY_WITH_K = /(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s?(k)\b(?![\w-])/gi;
const BARE_NUMBER = /\d[\d,]*(?:\.\d+)?/g;

const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

/**
 * Numbers that are not money: dates, years, times, order or booking references, and phone-style runs.
 * They are cut out before bare numbers are counted, so "2026-12-20" or "order ABC-12345" never reads as ₦2,026.
 * A figure that says it is money (₦, naira, k) is always counted first and is never cut out by these.
 */
const NOT_MONEY: ReadonlyArray<RegExp> = [
  /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, // 2026-12-20
  /\b(?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])\b(?![-/.]?\d)/g, // 2027-03 (year and month only)
  /\b(?:0?[1-9]|1[0-2])[-/.](?:19|20)\d{2}\b/g, // 03/2027
  /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, // 20/12/2026
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTHS}\\b\\.?,?\\s+\\d{4}\\b`, 'gi'), // 20 December 2026
  new RegExp(`\\b${MONTHS}\\b\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?\\d{4}\\b`, 'gi'), // December 20, 2026 / Dec 2026
  /\b(?:in|by|since|until|till|during|year)\s+(?:19|20)\d{2}\b(?![,\d])/gi, // by 2026
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/g, // 10:30
  /\b\d{3,4}\s?(?:hrs|hours)\b/gi, // 1430hrs
  /\b[a-z]{1,10}[-_#]?\d{3,}\b|\b\d{3,}[a-z]{1,10}\b/gi, // ORD-12345, AB1234, 4471A
  /(?:#|\b(?:ref(?:erence)?|order|booking|invoice|ticket|code|id)\b\s*[:#-]?\s*)\d{3,}\b/gi, // ref 4471, #4471
  /\b\d{10,}\b/g, // phone, account or ID-like run without separators
];

function toNaira(raw: string, unit: string | undefined): number {
  const n = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(n)) return Number.NaN;
  const u = unit?.toLowerCase();
  return u === 'k' ? n * 1_000 : u === 'm' ? n * 1_000_000 : n;
}

/** Amounts written with number words ("ninety thousand", "45 thousand"), which the digit patterns cannot see. */
const wordAmounts = (text: string) =>
  findAmounts(text).filter((s) => {
    const written = text.slice(s.start, s.end);
    return !/\d/.test(written) || /thousand|million|grand/i.test(written);
  });

function overlaps(ranges: Array<[number, number]>, at: number): boolean {
  return ranges.some(([a, b]) => at >= a && at < b);
}

/**
 * Every naira amount the text mentions: signed amounts, "x naira", "45k", and any plain number of 1,000 or more
 * that is not a date, year, time, reference or phone-style run.
 */
export function amountsMentioned(text: string): number[] {
  const found: number[] = [];
  const taken: Array<[number, number]> = [];
  for (const re of [MONEY_WITH_SIGN, MONEY_WITH_WORD, MONEY_WITH_K]) {
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      found.push(toNaira(m[1] ?? '', m[2]));
      taken.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
    }
  }
  const notMoney: Array<[number, number]> = [];
  for (const re of NOT_MONEY) {
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      const at = m.index ?? 0;
      if (!overlaps(taken, at)) notMoney.push([at, at + m[0].length]);
    }
  }
  for (const m of text.matchAll(BARE_NUMBER)) {
    const at = m.index ?? 0;
    if (overlaps(taken, at) || overlaps(notMoney, at)) continue;
    const n = Number(m[0].replace(/,/g, ''));
    if (Number.isFinite(n) && n >= 1_000) found.push(n);
  }
  // The shared reader adds the word forms the patterns above miss.
  for (const span of wordAmounts(text)) if (!found.includes(span.naira)) found.push(span.naira);
  return found.filter((n) => Number.isFinite(n));
}

export type LiteralAmountCheck = { ok: true } | { ok: false; route: 'person'; reason: 'no_amount' | 'amount_not_in_text' };

/**
 * The rule for any amount that is used from a vendor quote or a message: it must appear literally in the source text
 * (as written: "70k", "₦70,000", "70000 naira"). A total the code or a model worked out (10k extra plus 70k is 80k), a
 * converted figure or a guess is not in the text, so it is not used: it goes to a person. An amount of 0 or none is no amount.
 */
export function requireLiteralAmount(amountNaira: number | null | undefined, sourceText: string): LiteralAmountCheck {
  if (typeof amountNaira !== 'number' || !Number.isFinite(amountNaira) || amountNaira <= 0) return { ok: false, route: 'person', reason: 'no_amount' };
  const wanted = Math.round(amountNaira * 100);
  return amountsMentioned(sourceText).some((n) => Math.round(n * 100) === wanted) ? { ok: true } : { ok: false, route: 'person', reason: 'amount_not_in_text' };
}

/** Every figure written anywhere in the text, dates and references included. Used only to hunt for a protected figure. */
function everyFigure(text: string): number[] {
  const out = amountsMentioned(text);
  for (const m of text.matchAll(/\d[\d,]*/g)) {
    const n = Number(m[0].replace(/,/g, ''));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** Replace explicit money (₦, naira, "45k") with a placeholder. Plain numbers such as "3 bedrooms" stay. */
export function redactMoney(text: string): string {
  let out = text;
  for (const span of wordAmounts(text).reverse()) out = `${out.slice(0, span.start)}[amount]${out.slice(span.end)}`;
  for (const re of [MONEY_WITH_SIGN, MONEY_WITH_WORD, MONEY_WITH_K]) out = out.replace(new RegExp(re.source, re.flags), '[amount]');
  return out;
}

/**
 * Model output must not carry contact details or links, and every amount in it must be one the code
 * computed. `allowedNaira` is the set of amounts the code gave the model as facts; null skips the amount check.
 * `forbiddenNaira` (the buyer's ceiling or target, when the caller has them) must not appear in any form,
 * not even as a date or a reference number.
 */
export function checkModelText(
  text: string,
  allowedNaira: ReadonlyArray<number> | null,
  forbiddenNaira: ReadonlyArray<number> = [],
): OutputCheck {
  if (hasContactDetail(text)) return { ok: false, reason: 'contact_detail' };
  if (LINK.test(text)) return { ok: false, reason: 'link' };
  if (forbiddenNaira.length > 0) {
    const banned = new Set(forbiddenNaira.map((n) => Math.round(n * 100)));
    if (everyFigure(text).some((n) => banned.has(Math.round(n * 100)))) return { ok: false, reason: 'unknown_number' };
  }
  if (allowedNaira === null) return { ok: true }; // amounts not applicable (for example dates and ids)
  const allowed = new Set(allowedNaira.map((n) => Math.round(n * 100)));
  for (const amount of amountsMentioned(text)) {
    if (!allowed.has(Math.round(amount * 100))) return { ok: false, reason: 'unknown_number' };
  }
  return { ok: true };
}

/** Every string inside a parsed JSON value, so structured output is checked field by field. */
export function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) collectStrings(v, out);
  return out;
}
