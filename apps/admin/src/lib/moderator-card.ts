import { z } from 'zod';

export const MODERATOR_MODES = ['off', 'shadow', 'enforce'] as const;
export type ModeratorMode = (typeof MODERATOR_MODES)[number];

/** What the database says. Counts and settings only: the shape has no field for message text. */
export const moderatorOverviewSchema = z.object({
  mode: z.enum(MODERATOR_MODES),
  effective_mode: z.enum(['off', 'shadow', 'enforce', 'rules_only']),
  since: z.string().nullable(),
  outage_reason: z.string().nullable(),
  cap: z.object({
    day_kobo: z.number().int().nonnegative().optional(),
    alert_pct: z.number().int().min(1).max(100).optional(),
    spent_today_kobo: z.number().int().nonnegative(),
  }),
  shadow: z.array(
    z.object({
      state: z.string(),
      model_action: z.string(),
      sender_role: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),
});
export type ModeratorOverview = z.infer<typeof moderatorOverviewSchema>;

/** The word an admin types before the checker is switched to enforce. */
export const ENFORCE_CONFIRM_WORD = 'ENFORCE';

export function enforceConfirmed(typed: string): boolean {
  return typed.trim() === ENFORCE_CONFIRM_WORD;
}

/** Whole naira typed in the box to integer kobo. Null when it is not a whole, non-negative number. */
export function nairaToKobo(text: string): number | null {
  const clean = text.replace(/[,\s₦]/g, '');
  if (!/^\d{1,9}$/.test(clean)) return null;
  return Number(clean) * 100;
}

export const MODE_TEXT: Record<ModeratorMode, string> = {
  off: 'Off: the rules and the contact filter only',
  shadow: 'Test: the checker runs and is recorded, the rules decide',
  enforce: 'On: a message is delivered only after the checker allows it',
};

export const STATE_TEXT: Record<string, string> = {
  shadow_pending: 'Waiting for the checker',
  shadow_done: 'Checked',
  shadow_failed: 'Checker failed',
};

export const ACTION_TEXT: Record<string, string> = {
  allow: 'Would allow',
  block: 'Would stop',
  review: 'Would send to a person',
  none: 'No answer',
};

export type ShadowSummary = { total: number; checked: number; wouldStop: number; wouldReview: number; failed: number; waiting: number };

export function summariseShadow(rows: ModeratorOverview['shadow']): ShadowSummary {
  const sum = (pick: (r: ModeratorOverview['shadow'][number]) => boolean) => rows.filter(pick).reduce((n, r) => n + r.count, 0);
  return {
    total: sum(() => true),
    checked: sum((r) => r.state === 'shadow_done'),
    wouldStop: sum((r) => r.state === 'shadow_done' && r.model_action === 'block'),
    wouldReview: sum((r) => r.state === 'shadow_done' && r.model_action === 'review'),
    failed: sum((r) => r.state === 'shadow_failed'),
    waiting: sum((r) => r.state === 'shadow_pending'),
  };
}

export function outageText(overview: Pick<ModeratorOverview, 'effective_mode' | 'since' | 'outage_reason'>): string | null {
  if (overview.effective_mode !== 'rules_only') return null;
  return overview.outage_reason === 'cap'
    ? 'The checker reached its daily cap, so chat messages go through the rules only until the cap resets or is raised.'
    : 'The checker has been failing, so chat messages go through the rules only. It switches back by itself when the checker answers.';
}
