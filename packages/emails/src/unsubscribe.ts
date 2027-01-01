/**
 * The one-click unsubscribe token. Signed with a secret (UNSUBSCRIBE_SECRET), carries the person, the mode, the group and an
 * expiry, and nothing else: no address, name or phone. It works without signing in and turns off exactly the group it names.
 * Shared with the Edge Functions (copied by pnpm emails:sync-edge). No imports: WebCrypto only.
 */
/** 'newsletter' names a newsletter_subscribers row in uid, not a person: it turns that address off the list. */
export const UNSUBSCRIBE_GROUPS = ['quotes', 'booking', 'messages', 'reminders', 'offers', 'newsletter'] as const;
export type UnsubscribeGroup = (typeof UNSUBSCRIBE_GROUPS)[number];
export type UnsubscribeMode = 'buyer' | 'vendor';

export type UnsubscribePayload = { uid: string; mode: UnsubscribeMode; group: UnsubscribeGroup; exp: number };

export const UNSUBSCRIBE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type UnsubscribeVerdict =
  | { ok: true; payload: UnsubscribePayload }
  | { ok: false; code: 'malformed' | 'tampered' | 'expired' | 'wrong_group' | 'wrong_mode' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signUnsubscribeToken(
  input: { uid: string; mode: UnsubscribeMode; group: UnsubscribeGroup },
  secret: string,
  opts: { nowMs?: number; ttlMs?: number } = {},
): Promise<string> {
  if (!secret) throw new Error('unsubscribe_secret_missing');
  const payload: UnsubscribePayload = { ...input, exp: (opts.nowMs ?? Date.now()) + (opts.ttlMs ?? UNSUBSCRIBE_TTL_MS) };
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(body)));
  return `${body}.${toBase64Url(sig)}`;
}

export async function verifyUnsubscribeToken(
  token: string,
  secret: string,
  opts: { nowMs?: number; expectGroup?: UnsubscribeGroup; expectMode?: UnsubscribeMode } = {},
): Promise<UnsubscribeVerdict> {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (!secret || parts.length !== 2 || !parts[0] || !parts[1] || token.length > 600) return { ok: false, code: 'malformed' };
  const sig = fromBase64Url(parts[1]);
  const bodyBytes = fromBase64Url(parts[0]);
  if (!sig || !bodyBytes) return { ok: false, code: 'malformed' };
  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, new TextEncoder().encode(parts[0]));
  if (!valid) return { ok: false, code: 'tampered' };
  let payload: UnsubscribePayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(bodyBytes)) as UnsubscribePayload;
  } catch {
    return { ok: false, code: 'malformed' };
  }
  if (
    !payload || typeof payload.uid !== 'string' || !UUID.test(payload.uid) ||
    (payload.mode !== 'buyer' && payload.mode !== 'vendor') ||
    !(UNSUBSCRIBE_GROUPS as readonly string[]).includes(payload.group) || typeof payload.exp !== 'number'
  ) {
    return { ok: false, code: 'malformed' };
  }
  if (payload.exp < (opts.nowMs ?? Date.now())) return { ok: false, code: 'expired' };
  if (opts.expectGroup && payload.group !== opts.expectGroup) return { ok: false, code: 'wrong_group' };
  if (opts.expectMode && payload.mode !== opts.expectMode) return { ok: false, code: 'wrong_mode' };
  return { ok: true, payload };
}

/** The footer link (a page that shows the confirmation) and the one-click link (the Edge Function the mail client posts to). */
export function unsubscribeLinks(token: string, siteUrl: string, functionsUrl: string): { pageUrl: string; oneClickUrl: string } {
  return {
    pageUrl: `${siteUrl.replace(/\/$/, '')}/unsubscribe/?t=${encodeURIComponent(token)}`,
    oneClickUrl: `${functionsUrl.replace(/\/$/, '')}/unsubscribe?t=${encodeURIComponent(token)}`,
  };
}

/** RFC 8058 one-click headers. */
export function unsubscribeHeaders(oneClickUrl: string): Record<string, string> {
  return { 'List-Unsubscribe': `<${oneClickUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}
