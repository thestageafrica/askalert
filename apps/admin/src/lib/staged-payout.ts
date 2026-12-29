/** Paying vendors in parts: what the settings page and the payment page read. The switch itself is under Features. */
import { z } from 'zod';

export const TRIGGERS = {
  start: 'When the vendor starts the job',
  buyer_ok: 'When the vendor says it is ready and the buyer agrees',
  done: 'When the job is done',
  after_done: 'Some days after the job is done',
  staff: 'When staff decide',
} as const;
export type Trigger = keyof typeof TRIGGERS;
export const triggerName = (t: string | null | undefined): string => (t && t in TRIGGERS ? TRIGGERS[t as Trigger] : 'Not set');

const stageSchema = z.object({ name: z.string(), pct: z.number().int(), trigger: z.enum(['start', 'buyer_ok', 'done', 'after_done', 'staff']) });
export type Stage = z.infer<typeof stageSchema>;
export const stagedPayoutSchema = z.object({
  on: z.boolean(),
  wording_on: z.boolean(),
  plans: z.array(z.object({ id: z.string(), name: z.string(), stages: z.array(stageSchema), active: z.boolean(), is_default: z.boolean() })),
  categories: z.array(z.string()),
  running: z.number().int(),
  history: z.array(z.object({ at: z.string(), action: z.string(), by: z.string().nullable(), reason: z.string().nullable() })),
});
export type StagedPayout = z.infer<typeof stagedPayoutSchema>;
export type StagedPlan = StagedPayout['plans'][number];

/** The same rules the server checks, said before the button is pressed. */
export function planProblem(name: string, stages: Stage[]): string | null {
  if (name.trim().length < 2) return 'Give the plan a name.';
  if (stages.length < 2 || stages.length > 5) return 'A plan has 2 to 5 parts.';
  if (stages.some((s) => s.name.trim().length < 2)) return 'Give every part a name.';
  if (stages.some((s) => !Number.isInteger(s.pct) || s.pct < 5 || s.pct > 99)) return 'Every part is at least 5 percent.';
  const total = stages.reduce((n, s) => n + s.pct, 0);
  if (total !== 100) return `The parts add up to ${total} percent. They must make 100.`;
  if (!['done', 'after_done'].includes(stages[stages.length - 1]!.trigger)) return 'The last part must wait until the job is done.';
  return null;
}

const PART_STATE: Record<string, string> = {
  waiting: 'Waiting', waiting_answer: 'Waiting for the buyer', due: 'Due', processing: 'Released', paid: 'Paid', paused: 'Paused by a dispute', cancelled: 'Cancelled', failed: 'Failed',
};
export const partStateName = (s: string | null | undefined): string => PART_STATE[s ?? ''] ?? 'Not known';
