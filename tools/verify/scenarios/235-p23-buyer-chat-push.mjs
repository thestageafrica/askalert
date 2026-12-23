import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { drainClient } from './158-buyer-delivery-drain.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Buyer push for a vendor’s chat message: once, throttled, held in quiet hours, preference respected';

const repo = join(import.meta.dirname, '..', '..', '..');
const hours = (from, to) => {
  const h = (new Date().getUTCHours() + 1) % 24; // Lagos
  return { startHour: (h + from) % 24, endHour: (h + to) % 24 };
};

async function drain(ctx, ids) {
  globalThis.Deno = { env: { get: (k) => process.env[k] } };
  const push = await import(pathToFileURL(join(repo, 'supabase/functions/process-jobs/push-events.ts')).href);
  const sw = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/global-switches.ts')).href);
  sw.resetGlobalSwitchesCache();
  await ctx.admin.query("update public.push_event_deliveries set not_before = now() + interval '30 days' where id <> all($1::uuid[]) and status = 'queued'", [ids]);
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ ok: true, sent: 1, removed: 0, failed: 0, subscriptionCount: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const saved = { ...process.env };
  Object.assign(process.env, { SUPABASE_URL: 'https://example.invalid', CRON_SHARED_SECRET: 'test-secret', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
  try {
    await push.drainPushEvents(drainClient(ctx.admin, ctx.as, {}), () => {});
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ['SUPABASE_URL', 'CRON_SHARED_SECRET', 'SUPABASE_SERVICE_ROLE_KEY']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
  return calls;
}

async function chat(ctx, quiet = hours(3, 5), push = true) {
  const x = await makeChat(ctx);
  await ctx.admin.query(
    `insert into public.notification_preferences (user_id, quiet_hours) values ($1, $2::jsonb)
     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`,
    [x.buyer, JSON.stringify(quiet)],
  );
  if (!push) await ctx.admin.query("insert into public.notification_channel_prefs (user_id, mode, push_on) values ($1, 'buyer', false)", [x.buyer]);
  await ctx.admin.query(`insert into public.push_subscriptions (user_id, endpoint, keys) values ($1, $2, '{"p256dh":"k","auth":"a"}'::jsonb)`, [x.buyer, `https://push.invalid/${x.buyer}`]);
  return x;
}

const deliveries = async (ctx, x) =>
  (
    await ctx.admin.query(
      `select d.id, d.status, d.reason, n.mode, n.id as notification_id
         from public.push_event_deliveries d join public.notifications n on n.id = d.notification_id
        where n.user_id = $1 and n.event_type = 'chat_message' order by d.created_at, d.id`,
      [x.buyer],
    )
  ).rows;

export const tests = [
  {
    name: 'one vendor message pushes once, with the fixed key; no second queue',
    async run(ctx) {
      const x = await chat(ctx);
      await send(ctx.as, x.vendor, x.conversationId, 'I can come on Saturday');
      const rows = await deliveries(ctx, x);
      assert.equal(rows.length, 1, 'nothing queued for the buyer');
      assert.equal(rows[0].mode, 'buyer');
      const ids = [rows[0].id];
      assert.deepEqual(await drain(ctx, ids), [{ notificationId: rows[0].notification_id, pushKey: 'buyer_vendor_message' }]);
      assert.deepEqual(await drain(ctx, ids), []);
      const old = await ctx.admin.query("select count(*)::int as n from public.channel_outbox where payload->>'kind' = 'chat_relay_push' and payload->>'userId' = $1", [x.buyer]);
      assert.equal(old.rows[0].n, 0, 'the dead queue still fills');
    },
  },
  {
    name: 'a burst is throttled to one push',
    async run(ctx) {
      const x = await chat(ctx);
      for (const text of ['One', 'Two', 'Three']) await send(ctx.as, x.vendor, x.conversationId, text);
      const rows = await deliveries(ctx, x);
      assert.equal(rows.length, 3);
      const calls = await drain(ctx, rows.map((r) => r.id));
      assert.equal(calls.length, 1, `${calls.length} pushes`);
    },
  },
  {
    name: 'held in quiet hours, not exempt',
    async run(ctx) {
      const x = await chat(ctx, hours(0, 1));
      await send(ctx.as, x.vendor, x.conversationId, 'Are you there?');
      const [row] = await deliveries(ctx, x);
      assert.deepEqual(await drain(ctx, [row.id]), []);
      const after = (await deliveries(ctx, x))[0];
      assert.deepEqual([after.status, after.reason], ['queued', 'quiet_hours']);
    },
  },
  {
    name: 'preference off skips it',
    async run(ctx) {
      const x = await chat(ctx, hours(3, 5), false);
      await send(ctx.as, x.vendor, x.conversationId, 'Hello');
      const [row] = await deliveries(ctx, x);
      assert.ok(row, 'nothing queued for the buyer');
      assert.deepEqual(await drain(ctx, [row.id]), []);
      assert.equal((await deliveries(ctx, x))[0].reason, 'pref_off');
    },
  },
  {
    name: 'the words are fixed: title and body carry nothing from the message',
    async run() {
      const { pushEventByKey } = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/push-events.ts')).href);
      const e = pushEventByKey('buyer_vendor_message');
      assert.ok(e, 'not on the allowlist');
      assert.deepEqual(
        [e.title, e.body, e.group, e.throttleMinutes, e.quietExempt],
        ['New message', 'You have a new message. Open AskAlert to read it.', 'messages', 5, false],
      );
    },
  },
];
