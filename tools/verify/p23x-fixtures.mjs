/**
 * Shared fixtures for the agent-mode fix scenarios 230 to 236 (not a scenario itself).
 * A real request, a real vendor quote and a real buyer-vendor chat.
 */
import { assignHighRequestPlan } from './helpers.mjs';
import { addQuote, call, makeWorld } from './p13x-fixtures.mjs';

export { call };
export const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

export async function setFlag(admin, key, enabled) {
  await admin.query(
    `insert into public.app_settings (key, value) values ($1, jsonb_build_object('enabled', $2::boolean))
     on conflict (key) do update set value = excluded.value`,
    [key, enabled],
  );
}

export async function makeChat(ctx, { involvement = 'assist', budgetMax = 9000000, amount = 10000000, lockdown = false } = {}) {
  const { admin, as } = ctx;
  if (!lockdown) await setFlag(admin, 'ASSIST_ENABLED', true);
  const world = await makeWorld(ctx, { budgetMax });
  await assignHighRequestPlan(admin, world.buyer);
  const quote = await addQuote(ctx, world, { type: 'fixed', amount });
  const requestId = world.created.request_id;
  await admin.query(
    `update public.requests set need_payload = jsonb_set(coalesce(need_payload, '{}'::jsonb), '{involvement}', to_jsonb($2::text))
      where id = $1`,
    [requestId, involvement],
  );
  const conversationId = (
    await call(as, world.buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [requestId, quote.vendor.profileId])
  ).rows[0].r.conversation_id;
  return { world, quote, requestId, conversationId, buyer: world.buyer, vendor: quote.vendor };
}

export const send = (as, who, conversationId, body, role = null) =>
  call(as, who, 'select public.conversation_send($1, $2, $3, $4) as r', [conversationId, body, 'in_app', role]).then((r) => r.rows[0].r);

export const assistTurn = (as, conversationId, message) =>
  svc(as, 'select public.agent_hub_assist_turn($1, $2, null, null, null, $3, 0, 0) as r', [conversationId, message, 'rules']).then(
    (r) => r.rows[0].r,
  );
