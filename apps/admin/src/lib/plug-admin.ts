import { z } from 'zod';
import { formatNairaFromKobo } from './format-naira';
import { csvCell } from './payout-handling';

const count = z.number().int();
export const plugReferralsSchema = z.object({
  total: count,
  rows: z.array(z.object({
    id: z.string(), status: z.string(), mode: z.string(), source: z.string(), referrer_id: z.string(), invitee_id: z.string().nullable(),
    created_at: z.string(), cleared_at: z.string().nullable(), flag: z.string().nullable(), end_reason: z.string().nullable(), review_id: z.string().nullable(),
  })),
});
export type PlugReferral = z.infer<typeof plugReferralsSchema>['rows'][number];
export const plugReviewsSchema = z.object({
  total: count,
  rows: z.array(z.object({
    id: z.string(), referral_id: z.string(), reason_code: z.string(), evidence: z.record(z.number()), note: z.string().nullable(), created_at: z.string(),
    decided_at: z.string().nullable(), referral_status: z.string(), mode: z.string(), referrer_id: z.string(), invitee_id: z.string().nullable(),
  })),
});
export type PlugReview = z.infer<typeof plugReviewsSchema>['rows'][number];
const budgetSchema = z.object({ budget_minor: count, spent_minor: count, level: z.enum(['ok', 'warning', 'stopped']) });
export type PlugBudget = z.infer<typeof budgetSchema>;
export const plugRewardsSchema = z.object({
  budget: budgetSchema, total: count, sums: z.record(count),
  rows: z.array(z.object({ id: count, reward_id: z.string(), user_id: z.string(), mode: z.string(), step: count, kind: z.string(), event: z.string(), value_minor: count, at: z.string() })),
});
export type PlugRewardEvent = z.infer<typeof plugRewardsSchema>['rows'][number];
export const plugReportSchema = z.object({
  funnel: z.array(count).length(6), reward_cost_minor: count, cleared_commission_minor: count, sign_ups: count, sources: z.record(count), joined: count, flagged: count, budget: budgetSchema,
});
export type PlugReport = z.infer<typeof plugReportSchema>;
export const plugCodeSchema = z.union([
  z.object({ found: z.literal(false) }),
  z.object({ found: z.literal(true), code_id: z.string(), status: z.string(), mode: z.string(), created_at: z.string(), revoked_at: z.string().nullable(), joined: count, cleared: count, ended: count, flagged: count }),
]);
export const plugChecklistSchema = z.object({ on: z.boolean(), card_days: count, privacy: z.object({ at: z.string(), note: z.string(), page: z.string().nullable() }).nullable() });
export type PlugChecklist = z.infer<typeof plugChecklistSchema>;
export type PlugCode = z.infer<typeof plugCodeSchema>;

const WORDS: Record<string, string> = {
  INVITED: 'Invited', JOINED: 'Joined', VERIFIED: 'Verified', ACTIVE: 'Active', FIRST_JOB_PAID: 'First job paid', CLEARED: 'Cleared', REVERSED: 'Reversed', REJECTED: 'Rejected',
  LINK: 'Link', TYPED: 'Typed code', WHATSAPP: 'WhatsApp', LATE_ENTRY: 'Added later',
  same_bank_account: 'Same bank account', same_address: 'Same address', same_card: 'Same payer card', same_identity: 'Same checked identity', ring: 'People inviting each other in a circle', burst: 'Many friends in a short time',
  review_rejected: 'Review said no', staff_ended: 'Ended by staff', staff_removed: 'Removed by staff', dispute_lost: 'Dispute lost', below_minimum: 'Job below the minimum after a refund', chargeback: 'Card payment reversed by the bank', refunded: 'Job refunded',
  granted: 'Granted', vested: 'Vested', used: 'Used', expired: 'Expired', clawed_back: 'Clawed back', debt: 'Used before it was taken back',
  WHATSAPP_REQUEST: 'Request credit', FEE_WAIVER: 'Message credit', STARTER_DISCOUNT: 'Plan discount', STARTER_PLAN: 'Free plan month', CREDIT: 'Credit',
  buyer: 'Buyer', vendor: 'Vendor', shared: 'things in common', people: 'people', friends: 'friends', minutes: 'minutes',
};
export const plugWord = (code: string): string => WORDS[code] ?? code.replaceAll('_', ' ').toLowerCase();
/** { friends: 5, minutes: 60 } as "5 friends, 60 minutes". */
export const evidenceText = (evidence: Record<string, number>): string => Object.entries(evidence).map(([key, n]) => `${n} ${plugWord(key)}`).join(', ');

export const FUNNEL = ['Invited', 'Joined', 'Verified', 'Active', 'First job paid', 'Cleared'] as const;
/** Each stage with the share of the stage before that did not reach it. */
export const funnelRows = (funnel: readonly number[]) =>
  FUNNEL.map((name, at) => {
    const n = funnel[at] ?? 0;
    const before = funnel[at - 1] ?? 0;
    return { name, n, lost: at === 0 || before === 0 ? null : Math.round(((before - n) * 100) / before) };
  });
export const share = (part: number, whole: number): string => (whole > 0 ? `${Math.round((part * 1000) / whole) / 10}%` : 'None yet');

export const budgetWords = (b: PlugBudget): string => {
  const used = `${formatNairaFromKobo(b.spent_minor)} of ${formatNairaFromKobo(b.budget_minor)} used.`;
  if (b.level === 'stopped') return `${used} The budget is used up, so no new reward is given.`;
  if (b.level === 'warning') return `${used} At 100% no new reward is given.`;
  return used;
};

const PROBLEMS: readonly [string, string][] = [
  ['plug_privacy_required', 'Record that the Privacy Policy covers the card mark first.'],
  ['fields_invalid', 'Write at least 20 letters, and a web address that starts with https://.'],
  ['permission_denied', 'Your role cannot do this.'],
  ['reason_required', 'Write a reason of 5 to 300 characters.'],
  ['already_decided', 'Someone already decided this one.'],
  ['already_ended', 'This one has already ended.'],
];
export const plugProblem = (message: string): string => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'That did not work. Try again.';

const exportRow = z.record(z.union([z.string(), z.number(), z.null()]));
const COLUMNS = {
  referrals: ['id', 'status', 'mode', 'source', 'created_at', 'joined_at', 'cleared_at', 'flag', 'end_reason'],
  rewards: ['id', 'reward_id', 'mode', 'step', 'kind', 'event', 'value_minor', 'at'],
} as const;
export type ExportKind = keyof typeof COLUMNS;
/** Only the columns named here go in the file, whatever the server sends. Null when the answer is not a list of rows. */
export function plugCsv(kind: ExportKind, data: unknown): string | null {
  const parsed = z.array(exportRow).safeParse(data);
  if (!parsed.success) return null;
  return [COLUMNS[kind].join(','), ...parsed.data.map((row) => COLUMNS[kind].map((key) => csvCell(String(row[key] ?? ''))).join(','))].join('\n');
}
