/** What the plan screen says about allowance and credit, and which plan button it offers. */

export type LimitNotice =
  | { kind: 'none' }
  | { kind: 'covered'; label: string; line: string }
  | { kind: 'warn' | 'empty'; label: string; line: string };

const WORDS = { buyer: { one: 'request', many: 'requests' }, vendor: { one: 'lead', many: 'leads' } } as const;

/** `extraPriceMinor` is null while it is unknown: then nothing is claimed either way. 0 means one more cannot be bought. */
export function limitNotice(input: { mode: 'buyer' | 'vendor'; used: number; limit: number | undefined; balanceMinor: number; extraPriceMinor: number | null }): LimitNotice {
  const { mode, used, limit, balanceMinor, extraPriceMinor } = input;
  if (limit === undefined || extraPriceMinor === null) return { kind: 'none' };
  const pct = limit <= 0 ? 100 : Math.floor((used * 100) / limit);
  if (pct < 80) return { kind: 'none' };
  const word = WORDS[mode];
  const covers = extraPriceMinor > 0 ? Math.floor(balanceMinor / extraPriceMinor) : 0;
  if (covers >= 1) {
    return { kind: 'covered', label: '✓ Active plan', line: `After your plan ${word.many}, each extra ${word.one} uses credit. You have enough for ${covers} more.` };
  }
  return pct >= 100
    ? { kind: 'empty', label: 'Used up', line: `You have used your ${word.many}. Top up or upgrade to carry on.` }
    : { kind: 'warn', label: 'Almost there', line: `You are almost at your ${word.one} limit for this month.` };
}

export const RENEW_WINDOW_DAYS = 7;

export function daysLeft(endsAt: string | null | undefined, now = new Date()): number | null {
  const ends = endsAt ? Date.parse(endsAt) : Number.NaN;
  return Number.isNaN(ends) ? null : Math.ceil((ends - now.getTime()) / 86_400_000);
}

/** `renew` or nothing for a plan already held: nothing sits above Starter or Vendor Pro, so there is no upgrade to offer. */
export function planOffer(input: { mode: 'buyer' | 'vendor'; planSlug: string; endsAt: string | null | undefined; now?: Date }): 'get' | 'renew' | 'none' {
  const paid = input.mode === 'vendor' ? 'vendor_pro' : 'buyer_starter';
  if (input.planSlug !== paid) return 'get';
  const left = daysLeft(input.endsAt, input.now);
  return left !== null && left <= RENEW_WINDOW_DAYS ? 'renew' : 'none';
}

/** The usage screen's address for this side, or null while the Usage screens switch is off. */
export function usageLink(mode: 'buyer' | 'vendor', switches: Record<string, boolean> | null): string | null {
  return switches?.usage_history ? (mode === 'vendor' ? '/vendor/usage/' : '/app/usage/') : null;
}
