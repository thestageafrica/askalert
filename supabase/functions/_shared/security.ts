/**
 * The security log and blocks (migration 560). Nothing here may stop what it watches: every failure is swallowed, and a failed
 * look-up lets the person through. Only addresses, hashes and ids leave this file, and no log line holds any of them.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { clientIp, hashValue, rpc } from './account-env.ts';

export type SecurityKind = 'failed_sign_in' | 'reset' | 'code' | 'sign_up_device' | 'bad_webhook' | 'error' | 'staff_device';
export type Seen = { device?: string; key?: string; user?: string | null; details?: Record<string, unknown> };

const deviceHash = async (device?: string) => (device ? await hashValue(`device:${device}`) : '');

export async function noteSecurity(admin: SupabaseClient, req: Request | null, kind: SecurityKind, seen: Seen = {}): Promise<void> {
  try {
    await rpc(admin, 'security_note', { p_kind: kind, p_ip: req ? clientIp(req) : '', p_device: await deviceHash(seen.device), p_key: seen.key ?? '', p_user: seen.user ?? null, p_details: seen.details ?? {} });
  } catch {
    // Watching is never worth a failed sign-in.
  }
}

/** True when staff, or a detector that may block, stopped this address, device or person. */
export async function securityBlocked(admin: SupabaseClient, req: Request | null, seen: { device?: string; user?: string | null } = {}): Promise<boolean> {
  try {
    return await rpc<boolean>(admin, 'security_blocked', { p_ip: req ? clientIp(req) : '', p_device: await deviceHash(seen.device), p_user: seen.user ?? null, p_phone: null });
  } catch {
    return false;
  }
}

/** The person inside a session we just made ourselves. */
export function sessionUser(accessToken: string): string | null {
  try {
    const part = accessToken.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const sub = (JSON.parse(atob(part)) as { sub?: unknown }).sub;
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}
