/**
 * Scenario 182: the real process-jobs push events drain, with send-push replaced by a recording fake.
 * It proves the shared gate for vendor events: quiet hours hold a new-lead push and the 12 hour limit expires it, exempt events
 * go through, the person's switch and the kill switch stop a push, each answer of send-push gets its own reason, and a push is
 * sent once. Rows hold a status, a reason, an event key and counts only. All ids and values are made up.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { drainClient } from './158-buyer-delivery-drain.mjs';

export const title = 'Push events drain: quiet hours hold a vendor lead push, 12 hours expires it, exempt events go, switches stop, reasons are honest';

const repo = join(import.meta.dirname, '..', '..', '..');
const nowQuiet = () => { const h = (new Date().getUTCHours() + 1) % 24; return { startHour: h, endHour: (h + 1) % 24 }; };
const notQuiet = () => { const h = (new Date().getUTCHours() + 1) % 24; return { startHour: (h + 3) % 24, endHour: (h + 5) % 24 }; };

async function load() {
  globalThis.Deno = { env: { get: (k) => process.env[k] } };
  const drain = await import(pathToFileURL(join(repo, 'supabase/functions/process-jobs/push-events.ts')).href);
  const sw = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/global-switches.ts')).href);
  return { drain, sw };
}

async function withFake(answer, fn) {
  const calls = [];
  const realFetch = globalThis.fetch;
  const env = { u: process.env.SUPABASE_URL, s: process.env.CRON_SHARED_SECRET, k: process.env.SUPABASE_SERVICE_ROLE_KEY };
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    const a = typeof answer === 'function' ? answer() : answer;
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  };
  process.env.SUPABASE_URL = 'https://example.invalid';
  process.env.CRON_SHARED_SECRET = 'test-secret';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = realFetch;
    for (const [key, value] of [['SUPABASE_URL', env.u], ['CRON_SHARED_SECRET', env.s], ['SUPABASE_SERVICE_ROLE_KEY', env.k]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

const SENT = { status: 200, body: { ok: true, sent: 1, removed: 0, failed: 0, subscriptionCount: 1 } };

async function queue(admin, eventType, mode = 'vendor', { quiet = notQuiet(), push = true } = {}) {
  const u = randomUUID();
  await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, $2::jsonb)
                     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [u, JSON.stringify(quiet)]);
  if (!push) await admin.query('insert into public.notification_channel_prefs (user_id, mode, push_on) values ($1, $2, false)', [u, mode]);
  const n = (await admin.query(
    `insert into public.notifications (user_id, event_type, title, body, url, data, mode)
     values ($1, $2, 'T', 'B', $3, '{}'::jsonb, $4) returning id`, [u, eventType, mode === 'vendor' ? '/vendor/' : '/app/', mode])).rows[0].id;
  const row = (await admin.query('select id from public.push_event_deliveries where notification_id = $1', [n])).rows[0];
  return { u, n, id: row.id };
}
const state = async (admin, id) => (await admin.query('select status, reason, sent_count, failed_count, removed_count, not_before, attempt_count from public.push_event_deliveries where id = $1', [id])).rows[0];
async function run(ctx, mods, calls, id) {
  mods.sw.resetGlobalSwitchesCache();
  // Only this row is due: every other waiting row is pushed far into the future for the run.
  await ctx.admin.query("update public.push_event_deliveries set not_before = now() + interval '30 days' where id <> all($1::uuid[]) and status = 'queued' and (not_before is null or not_before < now() + interval '1 day')", [[].concat(id)]);
  const result = await mods.drain.drainPushEvents(drainClient(ctx.admin, ctx.as, {}), () => {});
  return result;
}
const cleanup = async (admin) => {
  await admin.query("delete from public.push_event_deliveries");
  await admin.query("update public.app_settings set value = 'true'::jsonb where key = 'push_events_enabled'");
};
const guarded = (tests) => tests.map((t) => ({ ...t, run: async (ctx) => { try { await cleanup(ctx.admin); return await t.run(ctx); } finally { await cleanup(ctx.admin); } } }));

export const tests = guarded([
  {
    name: 'a new-lead push in the vendor\'s quiet hours is held (queued, quiet_hours, waits), not sent; outside quiet hours it is sent once with fixed key and counts only',
    async run(ctx) {
      const mods = await load();
      const held = await queue(ctx.admin, 'vendor_lead', 'vendor', { quiet: nowQuiet() });
      await withFake(SENT, async (calls) => {
        const r = await run(ctx, mods, calls, held.id);
        assert.equal(r.held, 1);
        assert.equal(calls.length, 0, 'nothing is sent while held');
      });
      const s = await state(ctx.admin, held.id);
      assert.deepEqual([s.status, s.reason], ['queued', 'quiet_hours']);
      assert.ok(new Date(s.not_before) > new Date(), 'it waits until the quiet hours end');

      const free = await queue(ctx.admin, 'vendor_lead', 'vendor', { quiet: notQuiet() });
      await withFake(SENT, async (calls) => {
        const r = await run(ctx, mods, calls, free.id);
        assert.equal(r.sent, 1);
        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0].body, { notificationId: free.n, pushKey: 'vendor_new_lead' });
        // Running the drain again sends nothing more.
        await run(ctx, mods, calls, free.id);
        assert.equal(calls.length, 1, 'pushed once');
      });
      const t = await state(ctx.admin, free.id);
      assert.deepEqual([t.status, t.reason, t.sent_count], ['sent', 'push_sent', 1]);
    },
  },
  {
    name: 'a held new-lead push released after more than 12 hours is skipped as expired, nothing is sent, and the in-app notice stays',
    async run(ctx) {
      const mods = await load();
      const old = await queue(ctx.admin, 'vendor_lead', 'vendor', { quiet: notQuiet() });
      await ctx.admin.query("update public.push_event_deliveries set created_at = now() - interval '13 hours', reason = 'quiet_hours', not_before = now() - interval '1 minute' where id = $1", [old.id]);
      await withFake(SENT, async (calls) => {
        const r = await run(ctx, mods, calls, old.id);
        assert.equal(r.skipped, 1);
        assert.equal(calls.length, 0);
      });
      const s = await state(ctx.admin, old.id);
      assert.deepEqual([s.status, s.reason], ['skipped', 'expired']);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.notifications where id = $1', [old.n])).rows[0].n, 1);
      // Just under 12 hours still goes.
      const fresh = await queue(ctx.admin, 'vendor_lead', 'vendor', { quiet: notQuiet() });
      await ctx.admin.query("update public.push_event_deliveries set created_at = now() - interval '11 hours 50 minutes' where id = $1", [fresh.id]);
      await withFake(SENT, async (calls) => { assert.equal((await run(ctx, mods, calls, fresh.id)).sent, 1); });
    },
  },
  {
    name: 'exempt events (buyer chose your quote, a dispute, an account status change) are sent inside quiet hours; a payout update and a message are held',
    async run(ctx) {
      const mods = await load();
      for (const [type, expect] of [['quote_accepted', 'sent'], ['viewing_disputed_vendor', 'sent'], ['vendor_status', 'sent'], ['payout.paid', 'held'], ['chat_message', 'held']]) {
        const q = await queue(ctx.admin, type, 'vendor', { quiet: nowQuiet() });
        await withFake(SENT, async (calls) => {
          const r = await run(ctx, mods, calls, q.id);
          assert.equal(r[expect], 1, `${type} ${expect}`);
        });
      }
    },
  },
  {
    name: 'the person\'s Push master stops a group event (pref_off, nothing sent) but never a locked one; the kill switch stops group events (not_attempted push_events_off) but still sends locked ones',
    async run(ctx) {
      const mods = await load();
      const off = await queue(ctx.admin, 'vendor_lead', 'vendor', { push: false });
      const lockedOff = await queue(ctx.admin, 'vendor_status', 'vendor', { push: false });
      await withFake(SENT, async (calls) => {
        await run(ctx, mods, calls, [off.id, lockedOff.id]);
        assert.equal(calls.length, 1, 'only the locked event is sent with the Push master off');
        assert.equal(calls[0].body.pushKey, 'vendor_account_status');
      });
      assert.deepEqual([(await state(ctx.admin, off.id)).status, (await state(ctx.admin, off.id)).reason], ['skipped', 'pref_off']);
      assert.equal((await state(ctx.admin, lockedOff.id)).status, 'sent');

      await ctx.admin.query("update public.app_settings set value = 'false'::jsonb where key = 'push_events_enabled'");
      const group = await queue(ctx.admin, 'quote_accepted', 'vendor');
      const locked = await queue(ctx.admin, 'vendor.approved', 'vendor');
      await withFake(SENT, async (calls) => {
        await run(ctx, mods, calls, [group.id, locked.id]);
        assert.equal(calls.length, 1, 'a locked security message still sends with the switch off, the group event does not');
        assert.equal(calls[0].body.pushKey, 'vendor_account_status');
      });
      const g = await state(ctx.admin, group.id);
      assert.deepEqual([g.status, g.reason], ['not_attempted', 'push_events_off']);
      assert.equal((await state(ctx.admin, locked.id)).status, 'sent');
    },
  },
  {
    name: 'each answer of send-push gets its own reason: no_subscription, subscription_removed, pref_off; a duplicate within the throttle window is throttled',
    async run(ctx) {
      const mods = await load();
      const cases = [
        [{ status: 200, body: { ok: true, sent: 0, failed: 0, removed: 0, subscriptionCount: 0 } }, 'no_subscription', 0],
        [{ status: 200, body: { ok: true, sent: 0, failed: 0, removed: 2, subscriptionCount: 2 } }, 'subscription_removed', 2],
        [{ status: 200, body: { ok: true, skipped: 'pref_off', sent: 0, failed: 0, subscriptionCount: 0 } }, 'pref_off', 0],
      ];
      for (const [answer, reason, removed] of cases) {
        const q = await queue(ctx.admin, 'quote_accepted', 'vendor');
        await withFake(answer, async (calls) => { await run(ctx, mods, calls, q.id); assert.equal(calls.length, 1); });
        const s = await state(ctx.admin, q.id);
        assert.deepEqual([s.status, s.reason, s.removed_count], ['skipped', reason, removed]);
      }
      // two account-status notices (the vendor_status trigger and the approval notify) for one person: one push
      const u = randomUUID();
      const mk = (type) => ctx.admin.query("insert into public.notifications (user_id, event_type, title, body, url, data, mode) values ($1, $2, 'T', 'B', '/vendor/', '{}'::jsonb, 'vendor') returning id", [u, type]);
      await mk('vendor_status'); await mk('vendor.approved');
      const ids = (await ctx.admin.query('select id from public.push_event_deliveries where user_id = $1 order by created_at', [u])).rows.map((r) => r.id);
      assert.equal(ids.length, 2);
      mods.sw.resetGlobalSwitchesCache();
      await ctx.admin.query("update public.push_event_deliveries set not_before = now() + interval '30 days' where status = 'queued' and user_id <> $1", [u]);
      await withFake(SENT, async (calls) => {
        await mods.drain.drainPushEvents(drainClient(ctx.admin, ctx.as, {}), () => {});
        assert.equal(calls.length, 1, 'one push for one account change');
      });
      const states = await Promise.all(ids.map((id) => state(ctx.admin, id)));
      assert.deepEqual(states.map((s) => s.reason).sort(), ['push_sent', 'throttled']);
    },
  },
]);
