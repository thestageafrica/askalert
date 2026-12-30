/** The recruiter's own page: what the server sends, and the words for each state. No vendor is ever named here. */
import { z } from 'zod';

const reward = z.object({
  ref: z.string(), status: z.enum(['waiting', 'checking', 'ready', 'paid', 'cancelled']), wait: z.enum(['month_cap', 'budget', 'no_amount']).nullable(),
  gross_minor: z.number().int(), tax_minor: z.number().int(), net_minor: z.number().int(), at: z.string(), why: z.enum(['refund', 'dispute', 'rules']).nullable(),
});
export type RecruiterReward = z.infer<typeof reward>;
export const recruiterSchema = z.union([
  z.object({ state: z.literal('closed') }),
  z.object({
    state: z.enum(['join', 'open', 'paused', 'stopped']), terms: z.object({ version: z.number().int(), body: z.string() }).nullable(), code: z.string().nullable(), bank_ready: z.boolean(),
    reward_minor: z.number().int(), month_cap_minor: z.number().int(), tax_percent: z.number().int(), amounts: z.array(z.object({ category: z.string(), amount_minor: z.number().int() })),
    signed_up: z.number().int(), approved: z.number().int(), rewards: z.array(reward),
  }),
]);
export type Recruiter = z.infer<typeof recruiterSchema>;

const WAIT = { month_cap: 'Waiting: you reached this month’s limit', budget: 'Waiting: the programme is paused', no_amount: 'Waiting' } as const;
const WHY = { refund: 'Cancelled: the job was refunded', dispute: 'Cancelled: the job ended in a dispute', rules: 'Cancelled: it did not meet the rules' } as const;
export function rewardWords(r: RecruiterReward): string {
  if (r.status === 'waiting') return r.wait ? WAIT[r.wait] : 'Waiting for a first paid job';
  if (r.status === 'checking') return 'Waiting for the warranty time to pass';
  if (r.status === 'ready') return 'Being paid';
  if (r.status === 'paid') return 'Paid';
  return WHY[r.why ?? 'rules'];
}
