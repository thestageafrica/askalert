// Copied by scripts/sync-money-read.mjs from packages/core/src/money-read.ts. Do not edit here.
/**
 * The one reader of naira amounts written in free text. public.money_read(text) is its SQL twin;
 * both run the table in money-read.cases.json. Dependency-free: scripts/sync-money-read.mjs copies
 * this file where a package cannot import @askalert/core.
 *
 * It never joins digits from separate numbers, and it ignores dates, years, times, phone numbers,
 * reference numbers and counted quantities. Two different amounts in one text are "ambiguous".
 */

export type MoneySpan = { naira: number; start: number; end: number };

export type MoneyReading =
  | { status: 'one'; amountMinor: number; amounts: number[] }
  | { status: 'none'; amountMinor: null; amounts: number[] }
  | { status: 'ambiguous'; amountMinor: null; amounts: number[] };

/** The largest naira figure that still fits an integer number of kobo. */
const MAX_NAIRA = 21_000_000;

const MONTH =
  '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)';

/** Things that look like numbers and are not money. Each match is blanked, keeping the length. */
const NOT_MONEY: ReadonlyArray<RegExp> = [
  /(?:https?:\/\/|www\.)\S+|\S+@\S+/g,
  /(?<![\d,.])(?:\+\d[\d\s-]{8,}\d|234[\s-]?[789][01]\d[\d\s-]{6,}\d|0[789][01]\d[\s-]?\d{3}[\s-]?\d{4})(?!\d|,\d)/g,
  /(?<![\d,])(?:19|20)\d\d[-/](?:1[0-2]|0?[1-9])(?:[-/]\d{1,2})?(?!\d)/g,
  /(?<![\d,])\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)?\d\d(?!\d)/g,
  new RegExp(`(?<![\\d,.])\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?![a-z])(?:,?\\s*(?:19|20)\\d\\d)?`, 'g'),
  new RegExp(`(?<![a-z])${MONTH}\\s+(?:(?:19|20)\\d\\d|\\d{1,2}(?:st|nd|rd|th)?)(?!\\d|,\\d|[a-z])`, 'g'),
  /(?<![\d,])\d{1,2}(?::\d\d)(?!\d)|(?<![\d,.])\d{1,2}\s?[ap]\.?m(?![a-z])\.?/g,
  /(?<![\d,.])\d+(?:st|nd|rd|th)(?![a-z])/g,
  /(?:#|(?<![a-z])(?:ref|reference|invoice|order|booking|receipt|id|code|account|acct)(?![a-z])\.?(?:\s*(?:no\.?|number|#|is))?\s*[:#-]?)\s*[a-z]{0,5}-?\d[\d-]*(?!\d|,\d|[a-z])/g,
  /(?<![a-z0-9])(?!ngn\d|n\d)[a-z]{1,8}[-_]?\d{2,}[a-z0-9-]*/g,
  /(?<![\d,.])\d[\d,]*(?:\.\d+)?\s*(?:litres?|liters?|kg|km|metres?|meters?|sqm|pieces?|pcs|units?|guests?|pax|people|heads?|persons?|rooms?|days?|hours?|hrs?|weeks?|months?|years?|percent|plates?|cartons?|bags?|kva)(?![a-z])|\d+(?:\.\d+)?\s*%/g,
];

const UNITS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};

const UNIT_WORD = Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|');
const WORD = `(?:${UNIT_WORD}|hundred|thousand|million|grand|half|a|k)`;
const WORD_RUN = new RegExp(
  `(?<![a-z0-9])(?<!\\d\\s)(?:${UNIT_WORD}|a|half)(?![a-z])(?:(?:\\s+|-)(?:and\\s+)?${WORD}(?![a-z]))*(\\s*naira(?![a-z]))?`,
  'g',
);

const FIGURE =
  /(?:(₦|ngn|(?<![a-z])n(?=\d))\s*)?(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?!\d)(?:(\s*)(k|m|thousand|million|grand)(?![a-z0-9-]))?(\s*naira(?![a-z]))?/g;

function wordValue(run: string): number {
  let total = 0;
  let current = 0;
  const tokens = run.split(/[\s-]+/).filter((t) => t && t !== 'and' && t !== 'naira');
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    const next = tokens[i + 1];
    if (t in UNITS) current += UNITS[t]!;
    else if (t === 'half') current += 0.5;
    else if (t === 'a') {
      if (next !== 'half' && current === 0 && tokens[i - 1] !== 'half') current = 1;
    } else if (t === 'hundred') current = (current || 1) * 100;
    else if (t === 'million') {
      total += (current || 1) * 1_000_000;
      current = 0;
    } else {
      total += (current || 1) * 1_000;
      current = 0;
    }
  }
  return total + current;
}

const blank = (text: string, re: RegExp): string => text.replace(re, (m) => '#'.repeat(m.length));

/** Every amount written in the text, in order, with where it sits. */
export function findAmounts(input: string): MoneySpan[] {
  let text = (input ?? '').toLowerCase();
  for (const re of NOT_MONEY) text = blank(text, re);

  const found: MoneySpan[] = [];
  const add = (naira: number, start: number, raw: string) => {
    if (naira > 0 && naira <= MAX_NAIRA) found.push({ naira, start, end: start + raw.length });
  };

  text = text.replace(WORD_RUN, (run: string, naira: string | undefined, offset: number) => {
    const scaled = /(?<![a-z])(?:thousand|million|grand|k)(?![a-z])/.test(run);
    if (!scaled && !naira) return run;
    const value = wordValue(run);
    if (value < 1_000 && !naira) return run;
    add(value, offset, run.replace(/\s+$/, ''));
    return '#'.repeat(run.length);
  });

  for (const m of text.matchAll(FIGURE)) {
    const [raw, sign, whole, fraction, gap, scale, naira] = m;
    const base = Number(`${whole!.replace(/,/g, '')}${fraction ?? ''}`);
    let factor = 1;
    if (scale === 'm' || scale === 'million') factor = 1_000_000;
    else if (scale) factor = 1_000;
    // "10 m" of cable is not ten million unless the text says it is money.
    if (scale === 'm' && gap && !sign && !naira) continue;
    const marked = Boolean(sign || scale || naira || whole!.includes(','));
    if (!marked && (base < 1_000 || (base >= 1_990 && base <= 2_099))) continue;
    add(Math.round(base * factor * 100) / 100, m.index!, raw.replace(/\s+$/, ''));
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The single amount in a text, or why there is not one. */
export function readMoney(input: string): MoneyReading {
  const amounts = [...new Set(findAmounts(input).map((s) => Math.round(s.naira * 100)))];
  if (amounts.length === 1) return { status: 'one', amountMinor: amounts[0]!, amounts };
  return amounts.length === 0
    ? { status: 'none', amountMinor: null, amounts }
    : { status: 'ambiguous', amountMinor: null, amounts };
}

/** The text with every amount replaced. */
export function replaceAmounts(input: string, replacement: string): string {
  let out = input ?? '';
  for (const span of findAmounts(out).reverse()) out = `${out.slice(0, span.start)}${replacement}${out.slice(span.end)}`;
  return out;
}
