/**
 * Trust signals (migration 539): who signed in from where, sent to the database only at key events.
 * The device id is a random one our own page made. The address and the bank number are hashed here with the secret; no log line holds either.
 * A signal must never stop the thing it is about, so every failure is swallowed.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { deviceLabels } from './account-second-code.ts';
import { clientIp, hashValue, rpc } from './account-env.ts';

export type Signals = { device?: string; lang?: string; zone?: string; screen?: string };
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

/** What a page may send. Anything else in the body is ignored. */
export const readSignals = (body: Record<string, unknown>): Signals => ({
  device: text(body.device, 64), lang: text(body.lang, 12), zone: text(body.zone, 40), screen: ['small', 'medium', 'large'].includes(text(body.screen, 8)) ? text(body.screen, 8) : '',
});

export async function noteTrust(admin: SupabaseClient, req: Request, kind: 'sign_in' | 'failed_sign_in', userId: string | null, seen: Signals): Promise<void> {
  try {
    const ip = clientIp(req);
    await rpc(admin, 'trust_note', {
      p_kind: kind, p_user: userId, p_device_hash: seen.device ? await hashValue(`device:${seen.device}`) : '', p_ip: ip, p_ip_hash: ip ? await hashValue(`ip:${ip}`) : '',
      p_about: { ...deviceLabels(req.headers.get('user-agent') ?? ''), lang: seen.lang, zone: seen.zone, screen: seen.screen, country: text(req.headers.get('cf-ipcountry'), 2), network: '' },
    });
  } catch {
    // Not worth stopping a sign-in for.
  }
}

/** True only while staff rules are enforced and this one address tried too often. */
export async function addressBlocked(admin: SupabaseClient, req: Request): Promise<boolean> {
  try {
    const ip = clientIp(req);
    return ip !== '' && (await rpc<boolean>(admin, 'trust_ip_blocked', { p_ip_hash: await hashValue(`ip:${ip}`) }));
  } catch {
    return false;
  }
}

/** The number itself is never stored: only a salted hash, to see one account used by several people. */
export async function noteBank(admin: SupabaseClient, userId: string, bankCode: string, account: string): Promise<void> {
  try {
    await rpc(admin, 'trust_bank_note', { p_user: userId, p_bank_hash: await hashValue(`bank:${bankCode}:${account}`) });
  } catch {
    // The bank account is saved either way.
  }
}
