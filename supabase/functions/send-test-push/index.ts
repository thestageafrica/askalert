/**
 * The "Send a test" push button. The signed-in person calls it with their own session; it
 *   1. checks the session and finds the person,
 *   2. asks the database (notification_test_push_begin) whether a test may go: push switched off, no device, and the
 *      1-per-30-seconds and 10-per-hour limits are refused there; quiet hours are not checked, the person asked for this,
 *   3. calls send-push for the notice the database wrote, the same function every real push goes through, and waits,
 *   4. answers with the real counts: tried, accepted by the push service, failed, removed as gone, and error codes.
 * Only the person's own subscriptions are ever tried (send-push reads them by the notice's owner). Logs hold codes and
 * counts only: no id, endpoint, name or text.
 * Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SHARED_SECRET (the same ones process-jobs uses to call send-push).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { jsonCors, preflight } from '../_shared/cors.ts';
import { refusal, refusalFromBegin, resultFromSend, type TestPushResult } from './result.ts';
import { secondStepOk } from '../_shared/second-step.ts';
import { sessionPassed } from '../_shared/auth.ts';

const log = (event: string, fields: Record<string, unknown> = {}) => console.log(JSON.stringify({ event, ...fields }));

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  const reply = (result: TestPushResult, status = 200) => jsonCors(result, status, request);
  if (request.method !== 'POST') return jsonCors({ error: 'method_not_allowed' }, 405, request);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  if (!supabaseUrl || !serviceKey || !cronSecret) {
    log('test_push_not_configured');
    return reply(refusal('not_configured'), 500);
  }

  const jwt = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const client = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userError } = jwt ? await client.auth.getUser(jwt) : { data: null, error: new Error('no_token') };
  const userId = userData?.user?.id;
  if (userError || !userId) return reply(refusal('not_signed_in'), 401);
  if (!(await secondStepOk(userData.user, jwt, sessionPassed))) return reply(refusal('not_signed_in'), 403);

  const body = (await request.json().catch(() => null)) as { mode?: unknown } | null;
  const mode = body?.mode === 'vendor' ? 'vendor' : 'buyer';

  const { data: begin, error: beginError } = await client.rpc('notification_test_push_begin', { p_user_id: userId, p_mode: mode });
  if (beginError) {
    log('test_push_begin_failed', { code: String(beginError.code ?? 'rpc').slice(0, 20) });
    return reply(refusal('send_failed'));
  }
  const refused = refusalFromBegin(begin);
  if (refused) {
    log('test_push_refused', { reason: refused.reason });
    return reply(refused);
  }

  let result: TestPushResult;
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/send-push`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-askalert-cron-secret': cronSecret,
        // Lets the call through the gateway; send-push reads the cron secret first.
        authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({ notificationId: (begin as { notification_id: string }).notification_id }),
    });
    result = resultFromSend(res.status, await res.json().catch(() => null));
  } catch {
    result = resultFromSend(0, null);
  }
  log('test_push_done', { reason: result.reason, tried: result.tried, accepted: result.accepted, failed: result.failed, removed: result.removed, codes: result.errorCodes });
  return reply(result);
});

