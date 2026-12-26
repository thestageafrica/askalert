/**
 * moderate-message: the model layer of the chat moderator (second layer, after the rules and the contact filter).
 * Called by the database (pg_net) right after a message is stored, and once a minute by the sweep. Cron secret or service key only.
 *
 * For each waiting message it asks the model for a verdict and reports it to the database, which decides: release, stop,
 * or send to a person. Every failure ends with a person, never with delivery. It also probes the model while the chat is on
 * rules only, so the chat comes back by itself. Logs carry ids and codes only: never message text, names or numbers.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  decideFromModel,
  failureCode,
  isProviderFailure,
  MODERATOR_CAP_REASON,
  MODERATOR_SCHEMA,
  prepareModeratorRequest,
  REVIEW_ON_FAILURE,
  type ModerationOutcome,
} from '../_shared/claude/index.ts';
import { createEdgeRunner } from '../_shared/claude/supabase-db.ts';

const JSON_HEADERS = { 'content-type': 'application/json' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

type Waiting = { review_id: string; message_id: string; conversation_id: string; sender_role: string; body: string; attempts: number; mode: 'shadow' | 'enforce' };

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const provided = request.headers.get('x-askalert-cron-secret');
  const auth = request.headers.get('authorization');
  const authorized = (cronSecret && provided === cronSecret) || (serviceKey && auth === `Bearer ${serviceKey}`);
  if (!authorized) return json({ error: 'unauthorized' }, 401);
  if (!supabaseUrl || !serviceKey) return json({ error: 'server_misconfigured' }, 500);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const body = (await request.json().catch(() => ({}))) as { message_id?: unknown };
  const messageId = typeof body.message_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.message_id) ? body.message_id : null;
  const runner = createEdgeRunner(admin);

  const alert = async (code: string): Promise<void> => {
    await admin.rpc('ops_raise_job_alert', { p_queue: 'moderator', p_code: code });
  };

  let capHit = false;
  const summary = { checked: 0, released: 0, stopped: 0, to_person: 0, retried: 0, probe: 'none' as 'none' | 'ok' | 'failed' };

  // While on rules only: one harmless call to see whether the model is back.
  try {
    const probe = await admin.rpc('moderation_probe_due');
    if (probe.data === true) {
      const req = prepareModeratorRequest('Good morning, I can come on Tuesday at 10am.');
      const r = await runner.run<ModerationOutcome | null>({
        role: 'moderator',
        system: { stable: req.system },
        messages: [{ role: 'user', content: req.user }],
        schema: MODERATOR_SCHEMA,
        fallback: () => null,
      });
      if (r.source === 'fallback' && r.reason === MODERATOR_CAP_REASON) {
        // Still over its own cap: stay on rules only. The probe tries again later and the chat comes back when the cap resets.
        summary.probe = 'failed';
      } else {
        const ok = r.source === 'claude' || !isProviderFailure(r.reason);
        await admin.rpc('moderation_report_health', { p_ok: ok });
        summary.probe = ok ? 'ok' : 'failed';
      }
    }
  } catch {
    summary.probe = 'failed';
    await alert('probe_failed');
  }

  const claimed = await admin.rpc('moderation_claim_pending', { p_message_id: messageId, p_limit: 20 });
  if (claimed.error) {
    console.error(JSON.stringify({ fn: 'moderate-message', code: 'claim_failed' }));
    await alert('claim_failed');
    return json({ ok: false, code: 'claim_failed' }, 500);
  }
  const rows = (Array.isArray(claimed.data) ? claimed.data : []) as Waiting[];

  for (const row of rows) {
    if (capHit) break; // the cap switch already put the waiting messages with a person
    summary.checked += 1;
    try {
      const req = prepareModeratorRequest(row.body);
      const result = await runner.run<ModerationOutcome>({
        role: 'moderator',
        system: { stable: req.system },
        messages: [{ role: 'user', content: req.user }],
        schema: MODERATOR_SCHEMA,
        conversationId: row.conversation_id,
        fallback: () => REVIEW_ON_FAILURE,
      });

      if (result.source === 'claude') {
        const outcome = decideFromModel(result.value);
        await admin.rpc('moderation_report_health', { p_ok: true });
        const done = await admin.rpc('moderation_model_result', {
          p_review_id: row.review_id,
          p_action: outcome.action,
          p_flags: outcome.flags,
          p_code: outcome.code,
          p_score: outcome.score ?? null,
          p_model: result.model,
        });
        if (done.error) throw new Error('result_failed');
        if (row.mode === 'enforce') {
          if (outcome.action === 'allow') summary.released += 1;
          else if (outcome.action === 'block') summary.stopped += 1;
          else summary.to_person += 1;
        }
      } else if (result.reason === MODERATOR_CAP_REASON) {
        // Own spend cap reached: rules only at once, admins alerted, waiting messages to a person, later ones by the rules.
        capHit = true;
        if ((await admin.rpc('moderation_report_cap')).error) await alert('cap_not_recorded');
        summary.to_person += 1;
      } else {
        const provider = isProviderFailure(result.reason);
        await admin.rpc('moderation_report_health', { p_ok: !provider });
        const noted = await admin.rpc('moderation_model_failed', { p_review_id: row.review_id, p_code: failureCode(result.reason, result.source === 'fallback' ? result.detail : undefined), p_retry: provider });
        if (noted.error) await alert('failure_not_recorded');
        if (provider && row.attempts < 3) summary.retried += 1;
        else summary.to_person += 1;
      }
    } catch {
      // Whatever went wrong, the message stays where it is. The sweep tries again, then a person decides.
      await admin.rpc('moderation_model_failed', { p_review_id: row.review_id, p_code: 'checker_error', p_retry: true });
      summary.retried += 1;
      await alert('checker_error');
      console.error(JSON.stringify({ fn: 'moderate-message', code: 'checker_error', review_id: row.review_id }));
    }
  }

  console.log(JSON.stringify({ fn: 'moderate-message', ...summary }));
  return json({ ok: true, ...summary });
});
