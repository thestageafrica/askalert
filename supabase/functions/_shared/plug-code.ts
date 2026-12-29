/** Checking a referral code. Every refusal looks and takes the same: nobody learns whether a code exists, is revoked or whose it is. */
export type PlugDeps = {
  verifyCaptcha: (token: string) => Promise<boolean>;
  /** Counts a try. False once a device, an account or a network has had too many. */
  allowed: (people: string[], network: string) => Promise<boolean>;
  offer: () => Promise<{ on: boolean; bonus_minor?: number }>;
  open: (code: string, current: string | null) => Promise<{ id: string; days: number } | null>;
  codeOf: (id: string) => Promise<string | null>;
  ticket: (input: { code: string | null; id: string | null; source: 'TYPED' | 'LINK'; mode: 'buyer' | 'vendor' }) => Promise<string | null>;
  late: (userId: string, code: string) => Promise<'applied' | 'not_usable' | 'too_late' | 'invalid'>;
  /** The signed-in caller, or null. */
  userId: () => Promise<string | null>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};
export type PlugInput = { action: string; code: string; id: string; mode: string; device: string; captchaToken: string; ip: string; fromLinkServer: boolean };
export type PlugReply = { ok: boolean; code?: string; on?: boolean; bonus_minor?: number; ticket?: string; id?: string; days?: number; join?: string };

/** Limits count a network range, not one address: a new address in the same range is not a new start. */
export function networkRange(ip: string): string {
  if (/^\d+(\.\d+){3}$/.test(ip)) return `${ip.split('.').slice(0, 3).join('.')}.0/24`;
  if (!ip.includes(':')) return ip;
  const head = (ip.split('::')[0] ?? '').split(':').filter(Boolean);
  return `${[0, 1, 2].map((i) => (head[i] ?? '0').toLowerCase().replace(/^0+(?=.)/, '')).join(':')}::/48`;
}

/** Long enough to cover the difference between a code that is found and one that is not. */
export const SAME_TIME_MS = 700;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function answer(deps: PlugDeps, input: PlugInput): Promise<PlugReply> {
  const id = UUID.test(input.id) ? input.id : null;
  const mode = input.mode === 'vendor' ? 'vendor' : 'buyer';
  const network = input.ip && `n:${networkRange(input.ip)}`;
  switch (input.action) {
    case 'offer':
      return { ok: true, ...(await deps.offer()) };
    case 'check': {
      if (!(await deps.verifyCaptcha(input.captchaToken))) return { ok: false, code: 'captcha' };
      if (!(await deps.allowed([input.device && `d:${input.device}`], network))) return { ok: false, code: 'rate_limited' };
      const ticket = await deps.ticket({ code: input.code, id: null, source: 'TYPED', mode });
      return ticket ? { ok: true, ticket } : { ok: false, code: 'invalid' };
    }
    case 'late': {
      const user = await deps.userId();
      if (!user) return { ok: false, code: 'not_signed_in' };
      if (!(await deps.verifyCaptcha(input.captchaToken))) return { ok: false, code: 'captcha' };
      if (!(await deps.allowed([`u:${user}`, input.device && `d:${input.device}`], network))) return { ok: false, code: 'rate_limited' };
      const out = await deps.late(user, input.code);
      return out === 'applied' ? { ok: true } : { ok: false, code: out };
    }
    default:
  }
  // The rest is for the /p/ address on our own site, which proves itself with a shared secret.
  if (!input.fromLinkServer) return { ok: false, code: 'not_allowed' };
  switch (input.action) {
    case 'open': {
      if (!(await deps.allowed([], network))) return { ok: false, code: 'rate_limited' };
      const link = await deps.open(input.code, id);
      return link ? { ok: true, ...link } : { ok: false, code: 'invalid' };
    }
    case 'join': {
      const code = id && (await deps.codeOf(id));
      return code ? { ok: true, join: code } : { ok: false, code: 'invalid' };
    }
    case 'ticket': {
      if (!id || !(await deps.allowed([], network))) return { ok: false, code: 'invalid' };
      const ticket = await deps.ticket({ code: null, id, source: 'LINK', mode });
      return ticket ? { ok: true, ticket } : { ok: false, code: 'invalid' };
    }
    default:
      return { ok: false, code: 'invalid' };
  }
}

export async function plugCode(deps: PlugDeps, input: PlugInput): Promise<PlugReply> {
  const started = deps.now();
  const reply = await answer(deps, input);
  if (input.action === 'check' || input.action === 'late' || input.action === 'open') await deps.sleep(Math.max(0, SAME_TIME_MS - (deps.now() - started)));
  return reply;
}

/** Compares two secrets without stopping at the first difference. Never true for an empty one. */
export function sameSecret(given: string, expected: string): boolean {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
