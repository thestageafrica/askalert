/**
 * When the notification prompt shows. Pure rules, no browser calls, so they can be tested.
 * Storage holds only a timestamp and a one-word flag: nothing about the buyer.
 */
export const PUSH_PROMPT_DISMISSED_KEY = 'askalert.pushPromptDismissedAt';
export const PUSH_PROMPT_PENDING_KEY = 'askalert.pushPromptPending';
export const PUSH_PROMPT_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/** "Not now" hides the prompt for 7 days. An old "1" flag (set by an earlier build, no date) counts as just dismissed once. */
export function isPushPromptSnoozed(stored: string | null, now: number): boolean {
  if (!stored) return false;
  const at = stored === '1' ? now : Number(stored);
  if (!Number.isFinite(at)) return false;
  return now - at < PUSH_PROMPT_SNOOZE_MS;
}

export type PushPromptView = 'hidden' | 'ask' | 'blocked';

/** What the prompt shows once a request was sent. An enabled or unsupported browser shows nothing. */
export function pushPromptView(permission: string, snoozed: boolean): PushPromptView {
  if (permission === 'enabled' || permission === 'unsupported') return 'hidden';
  if (snoozed) return 'hidden';
  if (permission === 'blocked') return 'blocked';
  return 'ask';
}
