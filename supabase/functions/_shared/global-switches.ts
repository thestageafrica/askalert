/**
 * The global switches a super admin sets in the admin app, read by the Edge functions at send time with the service role:
 * the staged payout wording flag, and the quiet hours switch of each channel.
 *
 * The database fills every default (staged wording off, quiet hours on), so a missing row never changes behaviour. The answer is
 * kept for up to 60 seconds per function instance. A failed read keeps the last answer, or the defaults when there is none, and is
 * not cached, so the next send tries again. Nothing here is logged except a code.
 */
import type { RpcData } from './notification-prefs.ts';

export type GlobalSwitches = {
  /** Show the staged payout wording. Off unless the database says exactly true. */
  stagedWording: boolean;
  /** Quiet hours hold this channel. On unless the database says exactly false. */
  quiet: { whatsapp: boolean; push: boolean; email: boolean };
  /** Push for events is on. Off only when the database says exactly false; then only locked events and the test push still send. */
  pushEvents: boolean;
};

export const DEFAULT_GLOBAL_SWITCHES: GlobalSwitches = {
  stagedWording: false,
  quiet: { whatsapp: true, push: true, email: true },
  pushEvents: true,
};

export const GLOBAL_SWITCHES_TTL_MS = 60_000;

let cached: { at: number; value: GlobalSwitches } | null = null;

/** Reads the answer of global_switches_get(). Null when it is not the expected shape. */
export function parseGlobalSwitches(data: unknown): GlobalSwitches | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  return {
    stagedWording: d.staged_wording === true,
    quiet: {
      whatsapp: d.quiet_hours_whatsapp !== false,
      push: d.quiet_hours_push !== false,
      email: d.quiet_hours_email !== false,
    },
    pushEvents: d.push_events_enabled !== false,
  };
}

export async function loadGlobalSwitches(call: RpcData, nowMs: number = Date.now()): Promise<GlobalSwitches> {
  if (cached && nowMs - cached.at < GLOBAL_SWITCHES_TTL_MS && nowMs >= cached.at) {
    return cached.value;
  }
  const parsed = parseGlobalSwitches(await call('global_switches_get', {}));
  if (parsed) {
    cached = { at: nowMs, value: parsed };
    return parsed;
  }
  return cached?.value ?? DEFAULT_GLOBAL_SWITCHES;
}

/** For tests. */
export function resetGlobalSwitchesCache(): void {
  cached = null;
}
