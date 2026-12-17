import { hasContactDetail } from './mask';

export type OutputCheck = { ok: true } | { ok: false; reason: 'contact_detail' | 'link' | 'unknown_number' };

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|ng|net|org|io|co)\b/i;
const MONEY_WITH_SIGN = /(?:₦|ngn\s?|\bn(?=\d))\s?(\d[\d,]*(?:\.\d+)?)\s?(k|m)?/gi;
const MONEY_WITH_WORD = /(\d[\d,]*(?:\.\d+)?)\s?(k|m)?\s?naira/gi;
const BARE_NUMBER = /\d[\d,]*(?:\.\d+)?/g;

function toNaira(raw: string, unit: string | undefined): number {
  const n = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(n)) return Number.NaN;
  const u = unit?.toLowerCase();
  return u === 'k' ? n * 1_000 : u === 'm' ? n * 1_000_000 : n;
}

/** Every amount the text mentions, in naira: signed amounts, "x naira", and any bare number of 1,000 or more. */
export function amountsMentioned(text: string): number[] {
  const found: number[] = [];
  const taken: Array<[number, number]> = [];
  for (const re of [MONEY_WITH_SIGN, MONEY_WITH_WORD]) {
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      found.push(toNaira(m[1] ?? '', m[2]));
      taken.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
    }
  }
  for (const m of text.matchAll(BARE_NUMBER)) {
    const at = m.index ?? 0;
    if (taken.some(([a, b]) => at >= a && at < b)) continue;
    const n = Number(m[0].replace(/,/g, ''));
    if (Number.isFinite(n) && n >= 1_000) found.push(n);
  }
  return found.filter((n) => Number.isFinite(n));
}

/**
 * Model output must not carry contact details or links, and every amount in it must be one the code
 * computed. `allowedNaira` is the set of amounts the code gave the model as facts; null skips the amount check.
 */
export function checkModelText(text: string, allowedNaira: ReadonlyArray<number> | null): OutputCheck {
  if (hasContactDetail(text)) return { ok: false, reason: 'contact_detail' };
  if (LINK.test(text)) return { ok: false, reason: 'link' };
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
