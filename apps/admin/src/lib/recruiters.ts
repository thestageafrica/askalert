/** Cash rewards for people who bring vendors: what the server sends and the words staff read. */
import { z } from 'zod';

const row = z.object({
  id: z.string(), ref: z.string(), recruiter: z.string().nullable(), recruiter_id: z.string(), stopped: z.boolean(), vendor_profile_id: z.string(),
  status: z.enum(['waiting', 'checking', 'ready', 'asked', 'approved', 'paid', 'cancelled']), wait: z.string().nullable(), category: z.string().nullable(),
  gross_minor: z.number(), tax_minor: z.number(), net_minor: z.number(), flags: z.array(z.string()), clears_at: z.string().nullable(), asked_by_me: z.boolean().nullable(),
  paid_at: z.string().nullable(), paid_reference: z.string().nullable(), cancel_reason: z.string().nullable(),
  bank: z.object({ bank: z.string(), name: z.string(), last4: z.string(), paused: z.boolean() }).nullable(),
});
export type RewardRow = z.infer<typeof row>;
export const rewardsSchema = z.object({ on: z.boolean(), open: z.boolean(), spent_minor: z.number(), budget_minor: z.number(), recruiters: z.number(), rows: z.array(row) });
export const setupSchema = z.object({ terms: z.object({ version: z.number(), body: z.string(), created_at: z.string() }).nullable(), amounts: z.array(z.object({ category: z.string(), amount_minor: z.number() })), default_minor: z.number() });
export const booksSchema = z.array(z.object({ month: z.string(), rewards: z.number(), gross_minor: z.number(), tax_minor: z.number(), net_minor: z.number() }));

export const REWARD_STATUS: Record<RewardRow['status'], string> = {
  waiting: 'Waiting for a first paid job', checking: 'In the warranty time', ready: 'Ready to pay', asked: 'Needs a second person', approved: 'Approved: pay it now', paid: 'Paid', cancelled: 'Cancelled',
};
export const FLAG_NAMES: Record<string, string> = { same_address: 'Same address', same_card: 'Same bank card', buyer_is_recruiter: 'The recruiter was the first buyer', staff: 'Flagged by staff' };
export const WAIT_NAMES: Record<string, string> = { month_cap: 'Monthly limit reached', budget: 'The budget is used', no_amount: 'No amount is set' };
export const CANCEL_NAMES: Record<string, string> = {
  refunded: 'Job refunded', below_minimum: 'Refunded below the smallest job', dispute_lost: 'Dispute lost', chargeback: 'Card payment taken back', fraud: 'Fraud',
  same_bank_account: 'Same bank account', same_identity: 'Same identity', same_device: 'Same device', same_phone: 'Same phone number',
};

const PROBLEMS: [string, string][] = [
  ['bank_missing', 'This recruiter has not added a bank account yet.'], ['bank_paused', 'The bank account changed a short time ago. Wait until the pause ends.'], ['not_ready', 'This reward has moved on. The list is up to date now.'],
  ['own_request', 'Another person must approve what you asked for.'], ['own_reward', 'You cannot approve your own reward.'], ['fresh_code_required', 'Enter a new authenticator code.'],
  ['reference_required', 'Type the bank reference: 4 to 60 letters and numbers.'], ['terms_length', 'The terms need 50 to 20,000 letters.'], ['invalid_amount', 'Type an amount up to ₦100,000.'],
];
export const rewardProblem = (message: string): string | null => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? null;

/** The accountant's file: one line a month, no names. */
export function booksCsv(rows: z.infer<typeof booksSchema>): string {
  const naira = (minor: number) => (minor / 100).toFixed(2);
  return ['Month,Rewards paid,Gross (NGN),Withholding tax (NGN),Net paid (NGN)', ...rows.map((r) => [r.month, r.rewards, naira(r.gross_minor), naira(r.tax_minor), naira(r.net_minor)].join(','))].join('\r\n');
}
