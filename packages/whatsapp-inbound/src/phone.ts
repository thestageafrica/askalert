import { isUsernameAccountKey } from '@askalert/core';

/** Meta wa_id is digits without '+'. Default region NG when local 0… numbers appear. */
export function normalizeWaIdToE164(waId: string, defaultRegion = 'NG'): string | null {
  const trimmed = waId.trim();
  if (!trimmed) {
    return null;
  }

  let digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    return null;
  }

  if (trimmed.startsWith('+')) {
    const e164 = `+${digits}`;
    return /^\+[1-9][0-9]{7,14}$/.test(e164) ? e164 : null;
  }

  if (defaultRegion === 'NG') {
    if (digits.startsWith('0') && digits.length === 11) {
      digits = `234${digits.slice(1)}`;
    } else if (
      digits.length === 10 &&
      (digits.startsWith('7') || digits.startsWith('8') || digits.startsWith('9'))
    ) {
      digits = `234${digits}`;
    }
  }

  const e164 = `+${digits}`;
  return /^\+[1-9][0-9]{7,14}$/.test(e164) ? e164 : null;
}

/** HMAC-SHA256 phone hash — Web Crypto works in Node 20+ and Deno. */
export async function hashPhoneE164(phoneE164: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(phoneE164));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Redact phone for safe logs — never log full E.164. */
export function phoneLogToken(phoneE164: string): string {
  if (isUsernameAccountKey(phoneE164)) return '…user';
  const digits = phoneE164.replace(/\D/g, '');
  if (digits.length < 4) {
    return '***';
  }
  return `…${digits.slice(-4)}`;
}
