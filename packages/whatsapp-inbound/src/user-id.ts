import { isUsernameAccountKey, isWhatsAppUserId, usernameAccountKey } from '@askalert/core';
import { hashPhoneE164 } from './phone';

/** The raw ID is hashed with the same secret as numbers. Upper and lower case are different IDs. */
export const hashWhatsAppUserId = (userId: string, secret: string): Promise<string> => hashPhoneE164(userId, secret);

const encoder = new TextEncoder();
const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
};

async function sealKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`wa-user-id:${secret}`));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** A reply needs the real ID, and no row may hold it in the clear: the row holds this instead, readable only with the secret. */
export async function sealWhatsAppUserId(userId: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(secret), encoder.encode(userId)));
  return `${toBase64(iv)}.${toBase64(data)}`;
}

export async function openWhatsAppUserId(sealed: string, secret: string): Promise<string | null> {
  const [iv, data] = sealed.split('.');
  if (!iv || !data) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, await sealKey(secret), fromBase64(data));
    const userId = new TextDecoder().decode(plain);
    return isWhatsAppUserId(userId) ? userId : null;
  } catch {
    return null;
  }
}

/**
 * WHATSAPP_ALLOWLIST takes numbers ("+2348012345678") and WhatsApp user IDs ("NG.1234567890"), separated by commas with no
 * spaces. A user ID entry is turned into the key its account is known by, so the one allowlist rule works for both.
 */
export async function allowlistKeys(entries: readonly string[], secret: string): Promise<string[]> {
  return Promise.all(
    entries.map(async (entry) => (isWhatsAppUserId(entry) ? usernameAccountKey(await hashWhatsAppUserId(entry, secret)) : entry)),
  ).then((keys) => keys.filter((key, i) => key !== entries[i] || !isUsernameAccountKey(key)));
}
