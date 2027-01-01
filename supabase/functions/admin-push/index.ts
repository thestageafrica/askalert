/**
 * admin-push: push notices for staff (migration 561), apart from the ones buyers and vendors get (send-push).
 *   { action: "key" }   → the public key a browser needs, for a signed-in member of staff
 *   { action: "test" }  → one test notice to the caller's own devices
 *   { action: "drain" } → sends what waits; only process-jobs, with the cron secret
 * Secrets: ADMIN_VAPID_PUBLIC, ADMIN_VAPID_PRIVATE, VAPID_SUBJECT, CRON_SHARED_SECRET. Logs hold counts and codes only.
 */
import webpush from 'https://esm.sh/web-push@3.6.7';
import { staffPassed, verifyUser } from '../_shared/auth.ts';
import { logOutcome, rpc, serviceClient } from '../_shared/account-env.ts';
import { jsonCors, preflight } from '../_shared/cors.ts';
import { secretsMatch } from '../_shared/webhook-guard.ts';
import { deliverToSubscriptions, type DeliverResult, type PushSubscriptionRow } from '../send-push/deliver.ts';

type Waiting = { title: string; url: string; tag: string; kind: 'normal' | 'security'; devices: PushSubscriptionRow[] };
const BODY = { normal: 'Open Admin to see it.', security: 'Open Security in Admin to look at it.' };

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, req);
  const started = Date.now();
  const body = (await req.json().catch(() => ({}))) as { action?: unknown };
  const publicKey = Deno.env.get('ADMIN_VAPID_PUBLIC') ?? '';
  const privateKey = Deno.env.get('ADMIN_VAPID_PRIVATE') ?? '';
  const ready = publicKey !== '' && privateKey !== '';
  if (ready) webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? 'mailto:ops@askalert.com', publicKey, privateKey);
  const admin = serviceClient();
  const send = (devices: PushSubscriptionRow[], payload: object): Promise<DeliverResult> =>
    deliverToSubscriptions(devices, JSON.stringify(payload), {
      send: (subscription, message) => webpush.sendNotification(subscription, message, { urgency: 'high', TTL: 3600 }),
      markSent: (id) => rpc(admin, 'admin_push_result', { p_id: id, p_outcome: 'sent' }),
      removeGone: (id) => rpc(admin, 'admin_push_result', { p_id: id, p_outcome: 'removed' }),
      markFailed: (id) => rpc(admin, 'admin_push_result', { p_id: id, p_outcome: 'failed' }),
    });

  try {
    if (body.action === 'drain') {
      if (!(await secretsMatch(req.headers.get('x-askalert-cron-secret'), Deno.env.get('CRON_SHARED_SECRET') ?? ''))) return jsonCors({ code: 'not_authorised' }, 401, req);
      if (!ready) return jsonCors({ ok: false, code: 'keys_missing' }, 200, req);
      const total = { notices: 0, sent: 0, failed: 0, removed: 0 };
      for (const notice of await rpc<Waiting[]>(admin, 'admin_push_claim', { p_limit: 20 })) {
        const result = await send(notice.devices, { title: notice.title, body: BODY[notice.kind], url: notice.url, tag: notice.tag, kind: notice.kind });
        total.notices += 1;
        total.sent += result.sent;
        total.failed += result.failed;
        total.removed += result.removed;
      }
      logOutcome('admin-push', `drained_${total.notices}`, started);
      return jsonCors({ ok: true, ...total }, 200, req);
    }

    const auth = await verifyUser(req);
    if (!auth.ok) return auth.response;
    if (!(await staffPassed(auth)) || !(await rpc<boolean>(admin, 'security_is_staff', { p_user: auth.userId }))) return jsonCors({ ok: false, code: 'not_authorised' }, 403, req);
    if (!ready) return jsonCors({ ok: false, code: 'keys_missing' }, 200, req);
    if (body.action === 'key') return jsonCors({ ok: true, key: publicKey }, 200, req);
    if (body.action !== 'test') return jsonCors({ ok: false, code: 'unknown_action' }, 400, req);
    const begin = await rpc<{ reason?: string; devices?: PushSubscriptionRow[] }>(admin, 'admin_push_test', { p_user: auth.userId });
    if (begin.reason) return jsonCors({ ok: false, code: begin.reason }, 200, req);
    const devices = begin.devices ?? [];
    if (devices.length === 0) return jsonCors({ ok: false, code: 'no_device' }, 200, req);
    const result = await send(devices, { title: 'Test from AskAlert Admin', body: 'Push works on this device.', url: '/profile/?tab=alerts', tag: 'test', kind: 'normal' });
    logOutcome('admin-push', result.sent > 0 ? 'test_sent' : 'test_failed', started);
    return jsonCors({ ok: result.sent > 0, code: result.sent > 0 ? undefined : 'refused', sent: result.sent, tried: devices.length }, 200, req);
  } catch {
    logOutcome('admin-push', 'error', started);
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
