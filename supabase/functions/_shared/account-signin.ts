/**
 * Sign-in with an email or a WhatsApp number. Every refusal reads the same and takes at least the same time,
 * so nothing tells a guesser whether an account exists. No platform imports, so it can be tested.
 */
import type { Throttle } from './account-security.ts';

export const FAILURE_FLOOR_MS = 1500;
const NOBODY = 'nobody@invalid.askalert.com';

export type Identifier = { kind: 'email' | 'phone' | 'none'; value: string };

/** A Nigerian number in any usual shape, another number only with its +, or an email. */
export function readIdentifier(raw: string): Identifier {
  const value = raw.trim().toLowerCase();
  if (value.includes('@')) return { kind: 'email', value };
  const digits = value.replace(/[\s().-]/g, '');
  const e164 = /^0[789]\d{9}$/.test(digits)
    ? `+234${digits.slice(1)}`
    : /^234[789]\d{9}$/.test(digits)
      ? `+${digits}`
      : /^\+[1-9]\d{7,14}$/.test(digits)
        ? digits
        : null;
  return e164 ? { kind: 'phone', value: e164 } : { kind: 'none', value };
}

export type Session = { access_token: string; refresh_token: string };

export type SignInDeps = {
  verifyCaptcha: (token: string) => Promise<boolean>;
  throttleBegin: (keys: string[], captchaOk: boolean, shared: string[]) => Promise<Throttle>;
  throttleSuccess: (clear: string[], refund: string[]) => Promise<void>;
  emailForPhone: (phone: string) => Promise<string | null>;
  passwordSession: (email: string, password: string) => Promise<Session | null>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

export type SignInInput = { identifier: string; password: string; captchaToken: string; device: string; ip: string };

export type SignInReply = { ok: true; session: Session } | { ok: false; code: 'failed' | 'locked' | 'captcha_required' };

export async function signIn(deps: SignInDeps, input: SignInInput): Promise<SignInReply> {
  const who = readIdentifier(input.identifier);
  // Visitors with no device id must not share one counter.
  const own = [`id:${who.value}`, ...(input.device ? [`dev:${input.device}`] : [])];
  const shared = `ip:${input.ip || 'none'}`;
  const captchaOk = input.captchaToken ? await deps.verifyCaptcha(input.captchaToken) : false;
  const gate = await deps.throttleBegin(own, captchaOk, [shared]);
  if (gate.status === 'ok') await deps.sleep(gate.delay_ms ?? 0);
  const started = deps.now();
  const refuse = async (code: 'failed' | 'locked' | 'captcha_required'): Promise<SignInReply> => {
    await deps.sleep(Math.max(0, FAILURE_FLOOR_MS - (deps.now() - started)));
    return { ok: false, code };
  };
  if (gate.status === 'locked') return refuse('locked');
  if (gate.status === 'captcha') return refuse('captcha_required');

  const email = who.kind === 'email' ? who.value : who.kind === 'phone' ? await deps.emailForPhone(who.value) : null;
  // An unknown identifier still gets a password check, against an account that cannot exist.
  const session = await deps.passwordSession(email ?? NOBODY, input.password);
  if (!email || !session) return refuse('failed');
  await deps.throttleSuccess(own, [shared]);
  return { ok: true, session };
}
