/**
 * Bank account helpers with no dependencies, so the same file runs in the app, the tests and the
 * Supabase Edge Function (copied by scripts/sync-bank-match.mjs).
 *
 *  - nameMatch: is the name on the bank account the same person (or business) as the verified name?
 *  - bankSearchText / findBanks: find a bank from what a person types ("GTB", "first bank", "opay").
 *
 * Names are compared on the server only. Nothing here logs or stores a name.
 */

export type NameMatchResult = { result: 'match' | 'review'; score: number };

const TITLES = new Set([
  'MR', 'MRS', 'MISS', 'MS', 'DR', 'PROF', 'CHIEF', 'ALHAJI', 'ALHAJA', 'ENGR', 'ENG', 'ELDER',
  'PASTOR', 'MALLAM', 'MAL', 'HON', 'SIR', 'MADAM', 'OBA', 'PRINCE', 'PRINCESS',
]);
const BUSINESS_WORDS = new Set([
  'LTD', 'LIMITED', 'ENTERPRISES', 'ENTERPRISE', 'NIG', 'NIGERIA', 'VENTURES', 'VENTURE', 'SERVICES',
  'SERVICE', 'COMPANY', 'CO', 'AND', 'GLOBAL', 'INTERNATIONAL', 'NIGERIAN', 'PLC', 'INC', 'BN', 'RC',
]);

export function normalizeName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function coreTokens(raw: string): string[] {
  return normalizeName(raw)
    .split(' ')
    .filter((t) => t && !TITLES.has(t) && !BUSINESS_WORDS.has(t));
}

function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0] ?? 0;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const up = prev[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(up + 1, (prev[j - 1] ?? 0) + 1, diag + cost);
      diag = up;
    }
  }
  return prev[b.length] ?? 0;
}

function tokensAlike(a: string, b: string): boolean {
  if (a === b) return true;
  // An initial stands for a name that starts with it.
  if (a.length === 1) return b.startsWith(a);
  if (b.length === 1) return a.startsWith(b);
  const longest = Math.max(a.length, b.length);
  const allowed = longest >= 8 ? 2 : longest >= 5 ? 1 : 0;
  return allowed > 0 && distance(a, b) <= allowed;
}

/** Share of the shorter name's words that appear in the other name (order does not matter). */
function overlap(a: string[], b: string[]): { matched: number; of: number } {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const used = new Set<number>();
  let matched = 0;
  for (const token of short) {
    const at = long.findIndex((candidate, i) => !used.has(i) && tokensAlike(token, candidate));
    if (at >= 0) {
      used.add(at);
      matched += 1;
    }
  }
  return { matched, of: short.length };
}

/**
 * Compares the name the bank gives with the verified names (legal name, business name).
 * 'match' needs every word of the shorter name to be found, and at least two words, or a business
 * name with a single distinctive word that is the same. Anything else goes to an admin.
 */
export function nameMatch(accountName: string, verifiedNames: string[]): NameMatchResult {
  const account = coreTokens(accountName);
  let best = 0;
  for (const verified of verifiedNames) {
    const tokens = coreTokens(verified);
    if (account.length === 0 || tokens.length === 0) continue;
    const { matched, of } = overlap(account, tokens);
    const score = matched / of;
    const enough = matched >= 2 || (of === 1 && matched === 1 && Math.min(account.length, tokens.length) === 1 && account.length === tokens.length);
    if (enough && score === 1) return { result: 'match', score: 1 };
    best = Math.max(best, score);
  }
  return { result: 'review', score: Math.round(best * 100) / 100 };
}

const BANK_ALIASES: Array<[string, string]> = [
  ['GUARANTY TRUST', 'GTB GTBANK GT BANK GTCO'],
  ['FIRST BANK', 'FIRSTBANK FBN FIRST BANK OF NIGERIA'],
  ['UNITED BANK FOR AFRICA', 'UBA'],
  ['ZENITH', 'ZIB'],
  ['ACCESS', 'ACCESS DIAMOND'],
  ['STANBIC', 'STANBIC IBTC'],
  ['FIRST CITY MONUMENT', 'FCMB'],
  ['WEMA', 'ALAT'],
  ['POLARIS', 'SKYE'],
  ['UNION BANK', 'UNION'],
  ['STERLING', 'STERLING'],
  ['FIDELITY', 'FIDELITY'],
  ['ECOBANK', 'ECO BANK'],
  ['OPAY', 'PAYCOM OPAY'],
  ['PAYCOM', 'OPAY'],
  ['PALMPAY', 'PALM PAY'],
  ['MONIEPOINT', 'MONIE POINT'],
  ['KUDA', 'KUDA MICROFINANCE'],
  ['PROVIDUS', 'PROVIDUS'],
  ['STANDARD CHARTERED', 'STANCHART'],
  ['PREMIUM TRUST', 'PTB'],
  ['SUNTRUST', 'SUN TRUST'],
];

/** The name plus the short names people actually type, in one searchable string. */
export function bankSearchText(bankName: string): string {
  const name = normalizeName(bankName);
  const extra = BANK_ALIASES.filter(([key]) => name.includes(key)).map(([, alias]) => alias);
  return [name, ...extra].join(' ');
}

export type BankListItem = { code: string; name: string };

/** Banks whose name or short names contain every word typed. Best (shortest) names first. */
export function findBanks(banks: BankListItem[], query: string, limit = 12): BankListItem[] {
  const words = normalizeName(query).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  return banks
    .map((bank) => ({ bank, text: bankSearchText(bank.name) }))
    .filter(({ text }) => words.every((w) => text.includes(w)))
    .sort((a, b) => a.bank.name.length - b.bank.name.length)
    .slice(0, limit)
    .map(({ bank }) => bank);
}
