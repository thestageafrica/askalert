/**
 * Whether two people pay with the same card, without keeping the card. The digits are turned into a one-way mark here and go nowhere else: not to
 * the database, not to a log. While Plug is off no mark is made at all. Nothing here can stop or change a payment.
 */
import type { FlwVerifyData } from './flw-verify.ts';

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<unknown>;

/** What is hashed, or null when the payment was not a card or a part is missing. */
export function cardParts(card: FlwVerifyData['card']): string | null {
  const first = String(card?.first_6digits ?? '').replace(/\D/g, '');
  const last = String(card?.last_4digits ?? '').replace(/\D/g, '');
  const expiry = String(card?.expiry ?? '').replace(/\D/g, '');
  return first.length === 6 && last.length === 4 && expiry.length >= 3 ? `${first}|${last}|${expiry}` : null;
}

async function markOf(parts: string): Promise<string> {
  const { Deno: deno } = globalThis as { Deno?: { env: { get: (name: string) => string | undefined } } };
  const secret = deno?.env.get('AUTH_HASH_SECRET') || deno?.env.get('PHONE_HASH_SECRET');
  if (!secret) throw new Error('hash_secret_missing');
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, text.encode(`card:${parts}`));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function notePayerCard(rpc: Rpc, txRef: string, data: FlwVerifyData | undefined): Promise<void> {
  try {
    const parts = cardParts(data?.card);
    if (!parts) return;
    const on = await rpc('feature_on', { p_key: 'plug_enabled' }) as { data?: unknown } | null | undefined;
    if (on?.data !== true) return;
    await rpc('plug_note_card', { p_tx_ref: txRef, p_mark: await markOf(parts) });
  } catch {
    // A payment never waits for this.
  }
}
