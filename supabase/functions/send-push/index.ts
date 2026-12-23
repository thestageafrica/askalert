/**
 * Deliver web push for an in-app notification id.
 *
 * Library choice: npm `web-push` (via esm.sh). It is the standard VAPID
 * implementation, Deno-compatible through ESM, and does not use Firebase.
 * Set secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT,
 * SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SHARED_SECRET (or Authorization).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import webpush from 'https://esm.sh/web-push@3.6.7';
import { safeWebPath } from '../_shared/auth-email/web-links.ts';
import { PREF_OFF, checkNotificationPref, recordPrefSkip } from '../_shared/notification-prefs.ts';
import { pushTextFor } from '../_shared/push-copy.ts';
import { pushEventByKey, pushEventText, pushTag } from '../_shared/push-events.ts';
import { deliverToSubscriptions, type PushSubscriptionRow } from './deliver.ts';

const PUSH_ICON_PATH = '/icons/icon-192.png';
const PUSH_BADGE_PATH = '/icons/badge-96.png';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, x-client-info, apikey, content-type, x-askalert-cron-secret',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, 'content-type': 'application/json' },
  });
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

type Body = {
  notificationId?: string;
  /** The allowlisted event (push-events.ts) this push is for. Its fixed text is used; the notice's own text never is. */
  pushKey?: string;
  userId?: string;
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  const provided =
    request.headers.get('x-askalert-cron-secret') ??
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ??
    '';
  if (!cronSecret || !provided || !timingSafeEqualString(provided, cronSecret)) {
    return json({ error: 'unauthorized' }, 401);
  }

  const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:ops@askalert.com';
  if (!vapidPublic || !vapidPrivate) {
    return json({ error: 'vapid_not_configured' }, 500);
  }

  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'server_misconfigured' }, 500);
  }

  const client = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let notification: {
    id: string;
    user_id: string;
    title: string;
    body: string;
    url: string;
    mode: string | null;
    event_type: string | null;
    data: Record<string, unknown> | null;
  } | null = null;

  if (body.notificationId) {
    const { data, error } = await client
      .from('notifications')
      .select('id, user_id, title, body, url, mode, event_type, data')
      .eq('id', body.notificationId)
      .maybeSingle();
    if (error) {
      return json({ error: 'notification_lookup_failed' }, 500);
    }
    notification = data;
  }

  if (!notification) {
    return json({ error: 'notification_not_found' }, 404);
  }

  // The person's own push switch for this mode. Buyer notices carry their milestone in data; the kind decides the group, and a
  // locked kind (payment due, receipts, account and safety notices) is always sent.
  const pushMode: 'buyer' | 'vendor' = notification.mode === 'vendor' ? 'vendor' : 'buyer';
  const pushKind = typeof notification.data?.milestone === 'string' ? notification.data.milestone : (notification.event_type ?? '');
  const callRpc = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    const { data, error } = await client.rpc(fn, args);
    return error ? null : data;
  };
  if (/^[0-9a-f-]{36}$/i.test(notification.user_id)) {
    const pref = await checkNotificationPref(callRpc, { userId: notification.user_id, mode: pushMode, channel: 'push', kind: pushKind });
    if (!pref.allowed) {
      await recordPrefSkip(callRpc, { userId: notification.user_id, mode: pushMode, channel: 'push', kind: pushKind, ref: notification.id });
      return json({ ok: true, skipped: PREF_OFF, sent: 0, failed: 0, subscriptionCount: 0 });
    }
  }

  const { data: subs, error: subError } = await client
    .from('push_subscriptions')
    .select('id, endpoint, keys, failed_count')
    .eq('user_id', notification.user_id);

  if (subError) {
    return json({ error: 'subscription_lookup_failed' }, 500);
  }

  // Fixed text per milestone (push-copy.ts). The notice's own title and body can hold a vendor name, a request title or an amount,
  // so they are never sent in a push; the details stay in the app.
  const milestone = typeof notification.data?.milestone === 'string' ? notification.data.milestone : null;
  const allowlisted = pushEventByKey(body.pushKey);
  // The vendor offer shows the vendor's public business name and nothing else about the vendor (never the display name).
  let businessName: unknown = null;
  if (milestone === 'vendor_offer') {
    const profileId = (notification.data?.payload as { vendorProfileId?: unknown } | undefined)?.vendorProfileId;
    if (typeof profileId === 'string' && /^[0-9a-f-]{36}$/i.test(profileId)) {
      const { data: vp } = await client.from('vendor_profiles').select('business_name').eq('id', profileId).maybeSingle();
      businessName = vp?.business_name ?? null;
    }
  }
  if (milestone === 'job_started') {
    // The booking's vendor business name only; no usable name means the nameless sentence.
    const bookingId = (notification.data?.payload as { bookingId?: unknown } | undefined)?.bookingId;
    if (typeof bookingId === 'string' && /^[0-9a-f-]{36}$/i.test(bookingId)) {
      const { data: bk } = await client.from('bookings').select('vendor_profile_id').eq('id', bookingId).maybeSingle();
      if (bk?.vendor_profile_id) {
        const { data: vp } = await client.from('vendor_profiles').select('business_name').eq('id', bk.vendor_profile_id).maybeSingle();
        businessName = vp?.business_name ?? null;
      }
    }
  }
  const text = allowlisted ? pushEventText(allowlisted) : pushTextFor(milestone, businessName);
  const payload = JSON.stringify({
    title: text.title,
    body: text.body,
    // A notice stored before the link builder existed can hold an old shape (/app/request/<id>): repaired when sent.
    url: safeWebPath(notification.url, '/app/'),
    notificationId: notification.id,
    mode: notification.mode ?? 'buyer',
    // Files served from apps/web/public/icons; the badge is a transparent white mask.
    icon: PUSH_ICON_PATH,
    badge: PUSH_BADGE_PATH,
    // Omitted (undefined) for every push that is not a chat message.
    tag: pushTag(body.pushKey, notification.data) ?? undefined,
  });

  const result = await deliverToSubscriptions((subs ?? []) as PushSubscriptionRow[], payload, {
    send: (subscription, message) => webpush.sendNotification(subscription, message),
    markSent: (id) =>
      client.from('push_subscriptions').update({ last_success_at: new Date().toISOString(), failed_count: 0 }).eq('id', id),
    // The push service said 404 or 410: this subscription is gone for good, so the row is removed.
    removeGone: (id) => client.from('push_subscriptions').delete().eq('id', id),
    markFailed: (id, failedCount) => client.from('push_subscriptions').update({ failed_count: failedCount }).eq('id', id),
  });

  return json({ ok: true, ...result });
});
