import { countOf } from '@askalert/core';
import { z } from 'zod';

/** What the database says for the review screen: ids, categories and numbers. There is no field for message text. */
export const moderationReviewSchema = z.object({
  mode: z.enum(['off', 'shadow', 'enforce']),
  daily: z.array(z.object({ day: z.string(), category: z.string(), count: z.number().int() })),
  flagged: z.array(
    z.object({
      message_id: z.string(),
      conversation_id: z.string(),
      category: z.string(),
      score: z.number().nullable(),
      mode: z.string(),
      reason_code: z.string().nullable(),
      created_at: z.string(),
      mark: z.enum(['correct', 'wrong', 'missed']).nullable(),
    }),
  ),
  totals: z.object({
    days_reviewed: z.number().int(),
    checked: z.number().int(),
    errors: z.number().int(),
    unmarked_flags: z.number().int(),
    missed_last_7_days: z.number().int(),
  }),
  rates: z.array(z.object({ category: z.string(), correct: z.number().int(), wrong: z.number().int() })),
  eval_passed_at: z.string().nullable(),
});
export type ModerationReview = z.infer<typeof moderationReviewSchema>;

export const CATEGORY_TEXT: Record<string, string> = {
  none: 'Clean',
  contact_leak: 'Contact detail',
  scam: 'Scam',
  abuse: 'Abuse',
  prompt_injection: 'Orders to the assistant',
  off_platform_pay: 'Pay outside AskAlert',
  anger: 'Anger',
  unsure: 'Checker unsure',
  error: 'Not checked',
};

/** Proposed bar for turning "On". The owner can ask for other numbers. */
export const READY = {
  days: 7,
  checked: 200,
  falsePositivePct: 5,
  categoryFalsePositivePct: 10,
  categoryMinimumMarks: 10,
  errorPct: 2,
} as const;

/** Share of marked flags that were wrong, or null when nothing is marked. */
export function falsePositivePct(rate: { correct: number; wrong: number }): number | null {
  const marked = rate.correct + rate.wrong;
  return marked === 0 ? null : Math.round((rate.wrong / marked) * 1000) / 10;
}

export type CheckItem = { label: string; done: boolean; detail: string };

export function readiness(data: Pick<ModerationReview, 'totals' | 'rates' | 'eval_passed_at'>): CheckItem[] {
  const { totals, rates } = data;
  const all = rates.reduce((sum, r) => ({ correct: sum.correct + r.correct, wrong: sum.wrong + r.wrong }), { correct: 0, wrong: 0 });
  const overall = falsePositivePct(all);
  const badCategory = rates.filter(
    (r) => r.correct + r.wrong >= READY.categoryMinimumMarks && (falsePositivePct(r) ?? 0) > READY.categoryFalsePositivePct,
  );
  const total = totals.checked + totals.errors;
  const errorPct = total === 0 ? null : Math.round((totals.errors / total) * 1000) / 10;
  return [
    { label: `At least ${countOf(READY.days, 'day')} of tester chats`, done: totals.days_reviewed >= READY.days, detail: `${totals.days_reviewed} so far` },
    { label: `At least ${READY.checked} messages checked`, done: totals.checked >= READY.checked, detail: `${totals.checked} so far` },
    { label: 'Every flag marked', done: totals.checked > 0 && totals.unmarked_flags === 0, detail: `${totals.unmarked_flags} unmarked` },
    {
      label: `False positives at most ${READY.falsePositivePct}% overall and ${READY.categoryFalsePositivePct}% in any category`,
      done: overall !== null && overall <= READY.falsePositivePct && badCategory.length === 0,
      detail: overall === null ? 'Nothing marked yet' : `${overall}% overall${badCategory.length ? `, too high: ${badCategory.map((r) => CATEGORY_TEXT[r.category] ?? r.category).join(', ')}` : ''}`,
    },
    { label: 'Nothing marked as missed in the last 7 days', done: totals.missed_last_7_days === 0, detail: `${totals.missed_last_7_days} missed` },
    { label: `Checker failures at most ${READY.errorPct}%`, done: errorPct !== null && errorPct <= READY.errorPct, detail: errorPct === null ? 'Nothing checked yet' : `${errorPct}%` },
    { label: 'The 108-case set passed', done: data.eval_passed_at !== null, detail: data.eval_passed_at ? 'Confirmed by a super admin' : 'Run the script, then confirm below' },
  ];
}
