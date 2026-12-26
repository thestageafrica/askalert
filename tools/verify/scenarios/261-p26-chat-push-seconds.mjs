import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { drainClient } from './158-buyer-delivery-drain.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Chat push window: seconds, from the admin setting, per conversation and recipient';

const repo = join(import.meta.dirname, '..', '..', '..');
const lagosHour = () => (new Date().getUTCHours() + 1) % 24;
const window_ = (from, to) => ({ startHour: (lagosHour() + from) % 24, endHour: (lagosHour() + to) % 24 });

/** Runs the real push drain. Returns the send-push calls. */
async function drain(ctx) {
  globalThis.Deno = { env: { get: (k) => process.env[k] } };
  const push = await import(pathToFileURL(join(repo, 'supabase/functions/process-jobs/push-events.ts')).href);
  const sw = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/global-switches.ts')).href);
  sw.resetGlobalSwitchesCache();
  const calls = [];
  const realFetch = globalThis.fetch;
  const saved = { ...process.env };
  globalThis.fetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ ok: true, sent: 1, removed: 0, failed: 0, subscriptionCount: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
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
  // Setup leaves other notices in the queue (new lead, account status): only the chat push is counted here.
  return calls.filter((c) => c.pushKey === 'buyer_vendor_message');
}

async function chat(ctx) {
  // Only this scenario's rows may be claimed.
  await ctx.admin.query("update public.push_event_deliveries set status = 'skipped', reason = 'test_cleanup' where status = 'queued'");
  const x = await makeChat(ctx);
  await quietHours(ctx, x, window_(3, 5));
  await ctx.admin.query(`insert into public.push_subscriptions (user_id, endpoint, keys) values ($1, $2, '{"p256dh":"k","auth":"a"}'::jsonb)`, [x.buyer, `https://push.invalid/${x.buyer}`]);
  return x;
}

const quietHours = (ctx, x, hours) =>
  ctx.admin.query(
    `insert into public.notification_preferences (user_id, quiet_hours) values ($1, $2::jsonb)
     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`,
    [x.buyer, JSON.stringify(hours)],
  );

/** The simulated clock: everything already queued for the buyer gets that much older. */
const pass = (ctx, x, seconds) =>
  ctx.admin.query(
    `update public.push_event_deliveries
        set created_at = created_at - make_interval(secs => $2), updated_at = updated_at - make_interval(secs => $2),
            not_before = not_before - make_interval(secs => $2)
      where user_id = $1`,
    [x.buyer, seconds],
  );

const newUser = async (admin, role) => {
  const id = (await admin.query("insert into auth.users (id, email) values (gen_random_uuid(), gen_random_uuid() || '@p26.test') returning id")).rows[0].id;
  if (role) await admin.query("insert into public.user_roles (user_id, role, status) values ($1, $2, 'active')", [id, role]);
  return id;
};
const setWindow = (ctx, sub, seconds) => ctx.as({ role: 'authenticated', sub }, (c) => c.query('select public.set_chat_push_throttle_seconds($1)', [seconds]));

async function atSeconds(ctx, x, seconds) {
  const pushed = [];
  let now = 0;
  for (const at of seconds) {
    await pass(ctx, x, at - now);
    now = at;
    await send(ctx.as, x.vendor, x.conversationId, `message at ${at}`);
    if ((await drain(ctx)).length) pushed.push(at);
  }
  return pushed;
}

export const tests = [
  {
    name: 'by default, messages at 0, 10, 31 and 70 seconds push at 0, 31 and 70; the skipped one is recorded',
    async run(ctx) {
      // Another scenario may have left another window behind: this one is about the default.
      await ctx.admin.query("update public.app_settings set value = '30'::jsonb where key = 'chat_push_throttle_seconds'");
      const x = await chat(ctx);
      assert.deepEqual(await atSeconds(ctx, x, [0, 10, 31, 70]), [0, 31, 70]);
      const { rows } = await ctx.admin.query('select status, reason, event_key from public.push_event_deliveries where user_id = $1 order by created_at, id', [x.buyer]);
      assert.deepEqual(rows.map((r) => r.reason), ['push_sent', 'throttled', 'push_sent', 'push_sent']);
      assert.equal(rows[1].status, 'skipped');
    },
  },
  {
    name: 'the admin setting changes the window',
    async run(ctx) {
      const boss = await newUser(ctx.admin, 'admin_super');
      await setWindow(ctx, boss, 120);
      try {
        const x = await chat(ctx);
        assert.deepEqual(await atSeconds(ctx, x, [0, 31, 119, 121]), [0, 121]);
      } finally {
        await setWindow(ctx, boss, 30);
      }
    },
  },
  {
    name: 'only a super admin sets it, between 10 and 600, and each change is audited',
    async run(ctx) {
      const boss = await newUser(ctx.admin, 'admin_super');
      const ops = await newUser(ctx.admin, 'admin_operations');
      const audits = async () => (await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'chat_push_throttle_changed'")).rows[0].n;
      const before = await audits();
      await assert.rejects(setWindow(ctx, ops, 60), /not_authorised/);
      for (const bad of [9, 601, null]) await assert.rejects(setWindow(ctx, boss, bad), /invalid_value/);
      await setWindow(ctx, boss, 10);
      await setWindow(ctx, boss, 600);
      await setWindow(ctx, boss, 30);
      assert.equal((await audits()) - before, 3);
    },
  },
];
