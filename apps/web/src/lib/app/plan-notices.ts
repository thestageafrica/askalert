/** What the plan screen says about allowance and credit, and where its usage link goes. */

export type LimitNotice =
  | { kind: 'none' }
  | { kind: 'covered'; label: string; line: string }
  | { kind: 'warn' | 'empty'; label: string; line: string };

const WORDS = {
  buyer: { one: 'request', many: 'requests' },
  vendor: { one: 'lead', many: 'leads' },
  chat: { one: 'chat message', many: 'chat messages' },
} as const;

/** `extraPriceMinor` is null while it is unknown: then nothing is claimed either way. 0 means one more cannot be bought. */
export function limitNotice(input: { mode: 'buyer' | 'vendor' | 'chat'; used: number; limit: number | undefined; balanceMinor: number; extraPriceMinor: number | null }): LimitNotice {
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

/**
 * The line above the message box, the same for buyers and vendors. Past the allowance the server takes each message from
 * credit, so while credit covers one more this only says so.
 */
export function chatNotice(input: { used: number; limit: number; balanceMinor: number; extraPriceMinor: number | null }): { covered: boolean; line: string | null } {
  if (input.limit <= 0 || input.limit >= 100_000) return { covered: true, line: null };
  const notice = limitNotice({ mode: 'chat', ...input });
  return {
    covered: notice.kind === 'covered',
    line: notice.kind === 'none' ? `${Math.max(0, input.limit - input.used)} of ${input.limit} chat messages left` : notice.line,
  };
}

/** The usage screen's address for this side, or null while the Usage screens switch is off. */
export function usageLink(mode: 'buyer' | 'vendor', switches: Record<string, boolean> | null): string | null {
  return switches?.usage_history ? (mode === 'vendor' ? '/vendor/usage/' : '/app/usage/') : null;
}
