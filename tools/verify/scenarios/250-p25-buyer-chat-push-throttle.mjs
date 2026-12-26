import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { drainClient } from './158-buyer-delivery-drain.mjs';
import { addQuote } from '../p13x-fixtures.mjs';
import { call, makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Buyer chat push: one per conversation per window from the last send, released from quiet hours, one tag';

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
  // The window is a setting since migration 211 (default 30 s). These tests pin it to 5 minutes.
  await ctx.admin.query("update public.app_settings set value = '300'::jsonb where key = 'chat_push_throttle_seconds'");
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

const rows = async (ctx, x) =>
  (await ctx.admin.query('select status, reason, event_key from public.push_event_deliveries where user_id = $1 order by created_at, id', [x.buyer])).rows;

/** One vendor message at each minute of the simulated clock, drained at once. Returns the minutes that pushed. */
async function atMinutes(ctx, x, minutes) {
  const pushed = [];
  let now = 0;
  for (const minute of minutes) {
    await pass(ctx, x, (minute - now) * 60);
    now = minute;
    await send(ctx.as, x.vendor, x.conversationId, `message at ${minute}`);
    const calls = await drain(ctx);
    assert.ok(calls.length <= 1, `${calls.length} pushes for one message`);
    if (calls.length) pushed.push(minute);
  }
  return pushed;
}

export const tests = [
  {
    name: 'messages at 0, 1, 6 and 12 minutes: sent, throttled, sent, sent, each with its row',
    async run(ctx) {
      const x = await chat(ctx);
      assert.deepEqual(await atMinutes(ctx, x, [0, 1, 6, 12]), [0, 6, 12]);
      assert.deepEqual(
        (await rows(ctx, x)).map((r) => [r.status, r.reason, r.event_key]),
        [['sent', 'push_sent'], ['skipped', 'throttled'], ['sent', 'push_sent'], ['sent', 'push_sent']].map((r) => [...r, 'buyer_vendor_message']),
      );
    },
  },
  {
    name: 'a message every minute for 20 minutes pushes at 0, 5, 10, 15 and 20: a skipped one does not renew the window',
    async run(ctx) {
      const x = await chat(ctx);
      assert.deepEqual(await atMinutes(ctx, x, Array.from({ length: 21 }, (_, i) => i)), [0, 5, 10, 15, 20]);
      const all = await rows(ctx, x);
      assert.equal(all.filter((r) => r.status === 'skipped' && r.reason === 'throttled').length, 16);
    },
  },
  {
    name: 'the window belongs to one conversation: a second vendor’s message pushes at once',
    async run(ctx) {
      const x = await chat(ctx);
      const other = await addQuote(ctx, x.world, { type: 'fixed', amount: 9500000 });
      const second = (await call(ctx.as, x.buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [x.requestId, other.vendor.profileId])).rows[0].r.conversation_id;
      await ctx.admin.query("update public.push_event_deliveries set status = 'skipped' where status = 'queued'");
      await send(ctx.as, x.vendor, x.conversationId, 'first vendor');
      assert.equal((await drain(ctx)).length, 1);
      await send(ctx.as, other.vendor, second, 'second vendor');
      assert.equal((await drain(ctx)).length, 1, 'held back by the other conversation');
      await send(ctx.as, other.vendor, second, 'second vendor again');
      assert.equal((await drain(ctx)).length, 0);
    },
  },
  {
    name: 'messages held in quiet hours go out as one push, and the window starts when it is sent',
    async run(ctx) {
      const x = await chat(ctx);
      await quietHours(ctx, x, window_(0, 1));
      await send(ctx.as, x.vendor, x.conversationId, 'held one');
      assert.equal((await drain(ctx)).length, 0);
      await pass(ctx, x, 20 * 60);
      await send(ctx.as, x.vendor, x.conversationId, 'held two');
      assert.equal((await drain(ctx)).length, 0);
      await quietHours(ctx, x, window_(3, 5));
      await ctx.admin.query("update public.push_event_deliveries set not_before = now() where user_id = $1 and status = 'queued'", [x.buyer]);
      assert.equal((await drain(ctx)).length, 1, 'held messages must go out as one push');
      await send(ctx.as, x.vendor, x.conversationId, 'straight after');
      assert.equal((await drain(ctx)).length, 0, 'pushed twice within 5 minutes of a send');
    },
  },
  {
    name: 'turning the quiet-hours push switch off releases a held push within 90 seconds, also one held just after',
    async run(ctx) {
      const x = await chat(ctx);
      await quietHours(ctx, x, window_(0, 1));
      await send(ctx.as, x.vendor, x.conversationId, 'held');
      assert.equal((await drain(ctx)).length, 0);
      assert.deepEqual((await rows(ctx, x)).map((r) => [r.status, r.reason]), [['queued', 'quiet_hours']]);
      await ctx.admin.query("insert into public.app_settings (key, value) values ('quiet_hours_push', 'false'::jsonb) on conflict (key) do update set value = excluded.value");
      try {
        await pass(ctx, x, 90);
        assert.equal((await drain(ctx)).length, 1, 'still held with the switch off');
      } finally {
        await ctx.admin.query("update public.app_settings set value = 'true'::jsonb where key = 'quiet_hours_push'");
      }
    },
  },
  {
    name: 'one tag per conversation, and the service worker replaces and re-alerts by it',
    async run() {
      const { pushTag } = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/push-events.ts')).href);
      assert.equal(pushTag('buyer_vendor_message', { conversation_id: 'c1' }), pushTag('buyer_vendor_message', { conversation_id: 'c1', message_id: 'm2' }));
      assert.notEqual(pushTag('buyer_vendor_message', { conversation_id: 'c1' }), pushTag('buyer_vendor_message', { conversation_id: 'c2' }));
      assert.equal(pushTag('buyer_payment_confirmed', { conversation_id: 'c1' }), null);
      assert.match(readFileSync(join(repo, 'supabase/functions/send-push/index.ts'), 'utf8'), /pushTag\(body\.pushKey/);
      const worker = readFileSync(join(repo, 'apps/web/src/app/sw.ts'), 'utf8');
      assert.match(worker, /tag: data\.tag, renotify: true/);
    },
  },
  {
    name: 'cleanup: the chat push window is put back to its default',
    async run(ctx) {
      await ctx.admin.query("update public.app_settings set value = '30'::jsonb where key = 'chat_push_throttle_seconds'");
    },
  },
];
