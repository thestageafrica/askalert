/**
 * What every sender asks before it sends: "has this person switched this kind of message off, on this channel, in this mode?"
 * The answer comes from the database (notification_pref_check), which is also where the group of a message is decided, so the
 * rule lives in one place. A failed lookup lets the message through (a preference check never loses a payment notice).
 * Codes and ids only are ever logged: never an address, a number, a name or message text.
 */
import { signUnsubscribeToken, unsubscribeHeaders, unsubscribeLinks, type UnsubscribeGroup, type UnsubscribeMode } from './auth-email/unsubscribe.ts';

export type PrefVerdict = { allowed: boolean; group: string; locked: boolean };
/** Calls a database function and returns its data, or null when the call failed. */
export type RpcData = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export const PREF_OFF = 'pref_off';

export async function checkNotificationPref(
  call: RpcData,
  input: { userId: string | null | undefined; mode: 'buyer' | 'vendor'; channel: 'email' | 'whatsapp' | 'push'; kind: string },
): Promise<PrefVerdict> {
  if (!input.userId) return { allowed: true, group: 'locked', locked: true };
  const data = await call('notification_pref_check', {
    p_user_id: input.userId, p_mode: input.mode, p_channel: input.channel, p_kind: input.kind,
  });
  if (data && typeof data === 'object' && typeof (data as { allowed?: unknown }).allowed === 'boolean') {
    const d = data as { allowed: boolean; group?: unknown; locked?: unknown };
    return { allowed: d.allowed, group: typeof d.group === 'string' ? d.group : 'locked', locked: d.locked === true };
  }
  return { allowed: true, group: 'locked', locked: false };
}

/** A skipped send on a path that has no delivery table of its own. Ids and codes only. */
export async function recordPrefSkip(
  call: RpcData,
  input: { userId: string; mode: 'buyer' | 'vendor'; channel: 'email' | 'whatsapp' | 'push'; kind: string; ref?: string | null },
): Promise<void> {
  await call('record_notification_pref_skip', {
    p_user_id: input.userId, p_mode: input.mode, p_channel: input.channel, p_kind: input.kind, p_ref: input.ref ?? null,
  });
}

/**
 * Is this notice let through during quiet hours? Payment due, booking confirmed, the check-in code and visit reminders always are,
 * and so is anything for a request the buyer acted on in the last 30 minutes. The database decides (notification_quiet_exempt),
 * so every sender agrees. A failed lookup holds the notice, as quiet hours always did.
 */
export async function isQuietExempt(
  call: RpcData,
  input: { requestId: string | null | undefined; buyerUserId: string | null | undefined; kind: string },
): Promise<boolean> {
  const data = await call('notification_quiet_exempt', {
    p_request_id: input.requestId ?? null,
    p_buyer_user_id: input.buyerUserId ?? null,
    p_kind: input.kind,
  });
  return Boolean(data && typeof data === 'object' && (data as { exempt?: unknown }).exempt === true);
}

export type UnsubscribeEnv = { get(name: string): string | undefined };

/**
 * The unsubscribe link and headers for one email. Null for a message that cannot be switched off. 'not_configured' when the
 * signing secret or the functions address is missing: the caller does not send an email without the link.
 */
export async function unsubscribeFor(
  verdict: PrefVerdict,
  input: { userId: string; mode: UnsubscribeMode; siteUrl: string },
  env: UnsubscribeEnv,
): Promise<{ pageUrl: string; headers: Record<string, string> } | null | 'not_configured'> {
  if (verdict.locked) return null;
  const secret = env.get('UNSUBSCRIBE_SECRET') ?? '';
  const supabaseUrl = (env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  if (!secret || !supabaseUrl) return 'not_configured';
  const token = await signUnsubscribeToken({ uid: input.userId, mode: input.mode, group: verdict.group as UnsubscribeGroup }, secret);
  const links = unsubscribeLinks(token, input.siteUrl, `${supabaseUrl}/functions/v1`);
  return { pageUrl: links.pageUrl, headers: unsubscribeHeaders(links.oneClickUrl) };
}
