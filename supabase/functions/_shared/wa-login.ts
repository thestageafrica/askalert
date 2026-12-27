/**
 * Signing in by WhatsApp, from the page's side: a code to send, then asking whether the owner of the number has
 * replied 1. The page holds only the random attempt id. No platform imports.
 */
import { passwordProblem, type PasswordOwner } from './password-rules.ts';

export type WaPurpose = 'signin' | 'second_step' | 'recovery';
export type WaClaim = { status: 'waiting' | 'asked' | 'allowed' | 'blocked' | 'expired'; user_id?: string; purpose?: WaPurpose; session_id?: string | null };

export type WaDeps = {
  hash: (value: string) => Promise<string>;
  newCode: () => string;
  newAttempt: () => string;
  start: (args: Record<string, unknown>) => Promise<'ok' | 'limited' | 'collision'>;
  claim: (attemptHash: string, take: boolean) => Promise<WaClaim>;
};

export type WaStart = {
  purpose: WaPurpose;
  userId: string | null;
  sessionId: string | null;
  browser: string;
  os: string;
  place: string | null;
  ip: string;
};

export async function startWaLogin(deps: WaDeps, input: WaStart): Promise<{ ok: boolean; code?: string; login?: string; attempt?: string }> {
  const attempt = deps.newAttempt();
  for (let i = 0; i < 3; i += 1) {
    const login = deps.newCode();
    const result = await deps.start({
      p_attempt_hash: await deps.hash(`wa_attempt:${attempt}`),
      p_code_hash: await deps.hash(`wa_code:${login}`),
      p_purpose: input.purpose,
      p_user_id: input.userId,
      p_session_id: input.sessionId,
      p_browser: input.browser,
      p_os: input.os,
      p_place: input.place,
      p_source_hash: await deps.hash(`wa_source:${input.ip}`),
    });
    if (result === 'limited') return { ok: false, code: 'locked' };
    if (result === 'ok') return { ok: true, login: `${login.slice(0, 3)} ${login.slice(3)}`, attempt };
  }
  return { ok: false, code: 'failed' };
}

/** Where the attempt stands. With `take`, an allowed attempt of the expected kind is spent, once. */
export async function checkWaLogin(deps: WaDeps, attempt: string, expect: (claim: WaClaim) => boolean, take = true): Promise<WaClaim> {
  const hash = await deps.hash(`wa_attempt:${attempt}`);
  const seen = await deps.claim(hash, false);
  if (seen.status !== 'allowed') return { status: seen.status };
  if (!expect(seen)) return { status: 'expired' };
  return take ? deps.claim(hash, true) : seen;
}

/** A rough place for the confirmation message, from the edge headers. Never stored past the attempt. */
export function roughPlace(header: (name: string) => string | null): string | null {
  const city = header('cf-ipcity');
  const country = header('cf-ipcountry');
  const named = country && /^[A-Z]{2}$/.test(country) && country !== 'XX' ? new Intl.DisplayNames(['en'], { type: 'region' }).of(country) : null;
  return [city, named].filter(Boolean).join(', ') || null;
}

export type WaResetDeps = WaDeps & {
  owner: (userId: string) => Promise<PasswordOwner>;
  /** Whether the account has two-factor on. */
  factor: (userId: string) => Promise<string | null>;
  /** The authenticator's code, or a recovery code. Both count wrong tries. */
  secondFactor: (userId: string, factorId: string, code: string) => Promise<{ ok: boolean; code?: string }>;
  setPassword: (userId: string, password: string) => Promise<boolean>;
  /** Ends every session and device, locks the payout account and queues the WhatsApp notice. */
  done: (userId: string) => Promise<void>;
  mail: (userId: string) => Promise<void>;
};

/** A new password after WhatsApp said yes. WhatsApp alone is not enough where two-factor is on. */
export async function resetByWhatsApp(deps: WaResetDeps, input: { attempt: string; password: string; code: string }): Promise<{ ok: boolean; code?: string }> {
  const problem = passwordProblem(input.password);
  if (problem) return { ok: false, code: problem };
  const mine = (claim: WaClaim) => claim.purpose === 'recovery';
  const seen = await checkWaLogin(deps, input.attempt, mine, false);
  if (seen.status !== 'allowed' || !seen.user_id) return { ok: false, code: 'bad_link' };
  const personal = passwordProblem(input.password, await deps.owner(seen.user_id));
  if (personal) return { ok: false, code: personal };
  const factor = await deps.factor(seen.user_id);
  if (factor) {
    if (!input.code) return { ok: false, code: 'second_step_required' };
    const second = await deps.secondFactor(seen.user_id, factor, input.code);
    if (!second.ok) return { ok: false, code: second.code };
  }
  if ((await checkWaLogin(deps, input.attempt, mine)).status !== 'allowed') return { ok: false, code: 'bad_link' };
  if (!(await deps.setPassword(seen.user_id, input.password))) return { ok: false, code: 'failed' };
  await deps.done(seen.user_id);
  await deps.mail(seen.user_id);
  return { ok: true };
}
