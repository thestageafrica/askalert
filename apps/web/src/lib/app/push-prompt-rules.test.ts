import { describe, expect, it } from 'vitest';
import {
  isPushPromptSnoozed,
  PUSH_PROMPT_SNOOZE_MS,
  pushPromptView,
} from './push-prompt-rules';

const now = Date.UTC(2026, 11, 18);

describe('push prompt rules', () => {
  it('asks a buyer who has not chosen yet', () => {
    expect(pushPromptView('default', false)).toBe('ask');
    expect(pushPromptView('ios_needs_homescreen', false)).toBe('ask');
  });

  it('shows one line instead of the button when notifications are blocked', () => {
    expect(pushPromptView('blocked', false)).toBe('blocked');
  });

  it('shows nothing when notifications are on or cannot work', () => {
    expect(pushPromptView('enabled', false)).toBe('hidden');
    expect(pushPromptView('unsupported', false)).toBe('hidden');
  });

  it('stays hidden for 7 days after Not now, then asks again', () => {
    expect(isPushPromptSnoozed(String(now - 60_000), now)).toBe(true);
    expect(isPushPromptSnoozed(String(now - PUSH_PROMPT_SNOOZE_MS + 1000), now)).toBe(true);
    expect(isPushPromptSnoozed(String(now - PUSH_PROMPT_SNOOZE_MS - 1000), now)).toBe(false);
    expect(pushPromptView('default', true)).toBe('hidden');
    expect(pushPromptView('blocked', true)).toBe('hidden');
  });

  it('treats no value or a bad value as not snoozed, and the old flag as just dismissed', () => {
    expect(isPushPromptSnoozed(null, now)).toBe(false);
    expect(isPushPromptSnoozed('garbage', now)).toBe(false);
    expect(isPushPromptSnoozed('1', now)).toBe(true);
  });
});
