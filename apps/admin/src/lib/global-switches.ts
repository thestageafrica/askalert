import { z } from 'zod';
import { describeRuleError, type VerificationRulesClient } from './verification-rules';

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** The settings a super admin flips here. The database owns the keys, the role check and the audit row. */
export const STAGED_WORDING_KEY = 'staged_wording_enabled';
/** The push kill switch. On by default. Off: only locked messages and the test push still send. */
export const PUSH_EVENTS_KEY = 'push_events_enabled';
export const QUIET_CHANNELS = ['whatsapp', 'push', 'email'] as const;
export type QuietChannel = (typeof QUIET_CHANNELS)[number];
export const quietKey = (channel: QuietChannel) => `quiet_hours_${channel}` as const;

/** Typed to turn the staged payout wording on. Turning it off needs one confirmation, not a phrase. */
export const STAGED_WORDING_PHRASE = 'SHOW STAGED PAYOUTS';

export function stagedPhraseMatches(typed: string): boolean {
  return typed.trim() === STAGED_WORDING_PHRASE;
}

export type SwitchStatus = { enabled: boolean; changedBy: string | null; changedAt: string | null };

const statusSchema = z.array(
  z.object({
    key: z.string(),
    enabled: z.boolean(),
    changed_by: z.string().nullable().optional(),
    changed_at: z.string().nullable().optional(),
  }),
);

/** The defaults when nothing was ever changed, or the answer is not understood: staged wording off, quiet hours on. */
export function defaultStatus(key: string): SwitchStatus {
  return { enabled: key !== STAGED_WORDING_KEY, changedBy: null, changedAt: null };
}

export function parseSwitchStatus(data: unknown): Record<string, SwitchStatus> {
  const out: Record<string, SwitchStatus> = {
    [STAGED_WORDING_KEY]: defaultStatus(STAGED_WORDING_KEY),
    ...Object.fromEntries(QUIET_CHANNELS.map((c) => [quietKey(c), defaultStatus(quietKey(c))])),
    [PUSH_EVENTS_KEY]: defaultStatus(PUSH_EVENTS_KEY),
  };
  const parsed = statusSchema.safeParse(data);
  if (!parsed.success) return out;
  for (const row of parsed.data) {
    if (row.key in out) {
      out[row.key] = { enabled: row.enabled, changedBy: row.changed_by ?? null, changedAt: row.changed_at ?? null };
    }
  }
  return out;
}

export async function loadSwitchStatus(client: VerificationRulesClient): Promise<Result<Record<string, SwitchStatus>>> {
  const { data, error } = await client.rpc('admin_global_switch_status', {});
  if (error) return { ok: false, error: 'We could not load these settings.' };
  return { ok: true, value: parseSwitchStatus(data) };
}

/** Super admin only. The database checks the role and writes the audit row. It changes wording only. */
export async function saveStagedWording(client: VerificationRulesClient, enabled: boolean): Promise<Result<null>> {
  const { error } = await client.rpc('set_staged_wording', { p_enabled: enabled });
  if (error) return { ok: false, error: describeRuleError(error.message) };
  return { ok: true, value: null };
}

/** Super admin only. Resolves with how many waiting notices were released when a channel was turned off. */
export async function saveQuietSwitch(
  client: VerificationRulesClient,
  channel: QuietChannel,
  enabled: boolean,
): Promise<Result<number>> {
  const { data, error } = await client.rpc('set_quiet_hours_switch', { p_channel: channel, p_enabled: enabled });
  if (error) return { ok: false, error: describeRuleError(error.message) };
  return { ok: true, value: typeof data === 'number' ? data : 0 };
}

/** Super admin only. The database checks the role and writes the audit row. */
export async function savePushEvents(client: VerificationRulesClient, enabled: boolean): Promise<Result<null>> {
  const { error } = await client.rpc('set_push_events_enabled', { p_enabled: enabled });
  if (error) return { ok: false, error: describeRuleError(error.message) };
  return { ok: true, value: null };
}

export const CHAT_PUSH_SECONDS = { min: 10, max: 600, fallback: 30 } as const;

/** The window between two chat pushes for one conversation. Admins can read app_settings; only a super admin can set it. */
export async function loadChatPushSeconds(client: VerificationRulesClient): Promise<Result<number>> {
  const { data, error } = await client.from('app_settings').select('key, value');
  if (error || !Array.isArray(data)) return { ok: false, error: 'We could not load these settings.' };
  const value = (data as Array<{ key: string; value: unknown }>).find((row) => row.key === 'chat_push_throttle_seconds')?.value;
  return { ok: true, value: typeof value === 'number' ? value : CHAT_PUSH_SECONDS.fallback };
}

export async function saveChatPushSeconds(client: VerificationRulesClient, seconds: number): Promise<Result<null>> {
  if (!Number.isInteger(seconds) || seconds < CHAT_PUSH_SECONDS.min || seconds > CHAT_PUSH_SECONDS.max) {
    return { ok: false, error: `Enter a whole number from ${CHAT_PUSH_SECONDS.min} to ${CHAT_PUSH_SECONDS.max}.` };
  }
  const { error } = await client.rpc('set_chat_push_throttle_seconds', { p_seconds: seconds });
  if (error) return { ok: false, error: describeRuleError(error.message) };
  return { ok: true, value: null };
}

export function formatChanged(status: SwitchStatus): string {
  if (!status.changedAt) return 'Never changed.';
  const when = new Date(status.changedAt);
  const text = Number.isNaN(when.getTime()) ? status.changedAt : when.toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
  return `Last changed by ${status.changedBy ?? 'an admin'} on ${text} (Lagos time).`;
}
