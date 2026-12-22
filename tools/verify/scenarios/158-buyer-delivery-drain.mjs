import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'Buyer delivery drain: the real drain function sends, a failed notice is re-queued and sent once, nothing goes out twice';

const repo = join(import.meta.dirname, '..', '..', '..');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

/** The part of supabase-js the drain uses: rpc(name, namedArgs) and from('whatsapp_outbox').insert(row). */
export function drainClient(admin, as, control) {
  return {
    async rpc(fn, args = {}) {
      const keys = Object.keys(args);
      const values = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
      try {
        const res = await as({ role: 'service_role' }, (c) => c.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, values));
        return { data: res.rows[0].r, error: null };
      } catch (e) {
        return { data: null, error: { message: e.message, code: e.code } };
      }
    },
    from(table) {
      if (table === 'whatsapp_identities') {
        return {
          select: () => ({
            eq: (_column, id) => ({
              async maybeSingle() {
                const res = await admin.query('select phone_e164 from public.whatsapp_identities where id = $1', [id]);
                return { data: res.rows[0] ?? null, error: null };
              },
            }),
          }),
        };
      }
      assert.equal(table, 'whatsapp_outbox');
      return {
        async insert(row) {
          if (control.failInsert) throw new Error('simulated_outage');
          try {
            await admin.query(
              'insert into public.whatsapp_outbox (identity_id, thread_id, message_id, idempotency_key, payload, status) values ($1, $2, $3, $4, $5::jsonb, $6)',
              [row.identity_id, row.thread_id, row.message_id, row.idempotency_key, JSON.stringify(row.payload), row.status]);
            return { error: null };
          } catch (e) {
            return { error: { message: e.message } };
          }
        },
      };
    },
  };
}

async function setup(admin, as) {
  const w = await world(admin, as);
  // Isolated: no notices left behind by earlier scenarios.
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query('delete from public.whatsapp_identities where user_id = $1', [w.buyer]);
  const identityId = randomUUID();
  await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())',
    [identityId, `+2347${Math.floor(10000000 + Math.random() * 89999999)}`, `p158-${identityId}`, w.buyer]);
  await admin.query('update public.profiles set phone_e164 = (select phone_e164 from public.whatsapp_identities where id = $2) where id = $1', [w.buyer, identityId]);
  // Quiet hours that never match, so the test is the same at any hour.
  await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":0,"endHour":0}'::jsonb)
                     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [w.buyer]);
  const id = (await admin.query(
    `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body)
     values ($1, $2, 'booking_confirmed', 'whatsapp', 'queued', 'Booking confirmed', 'Your booking is confirmed.') returning id`, [w.requestId, w.buyer])).rows[0].id;
  return { w, identityId, id };
}

export async function loadDrain() {
  globalThis.Deno = { env: { get: (k) => process.env[k] } };
  return import(pathToFileURL(join(repo, 'supabase/functions/process-jobs/buyer-deliveries.ts')).href);
}
const outboxRows = async (admin, id) => (await admin.query('select id from public.whatsapp_outbox where idempotency_key = $1', [`buyer-status:booking_confirmed:${id}`])).rows;
const state = async (admin, id) => (await admin.query('select status, reason, attempt_count from public.buyer_update_deliveries where id = $1', [id])).rows[0];

export const tests = [
  {
    name: 'the real drain, with the claim returned by the database, sends a queued WhatsApp notice and logs no error',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const { w, id } = await setup(admin, as);
      const logs = [];
      const result = await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), (f) => logs.push(f));
      assert.deepEqual(logs, [], 'no log lines at all: no claim failure, no delivery error');
      assert.deepEqual(result, { claimed: 1, sent: 1, skipped: 0, failed: 0, held: 0 });
      assert.equal((await outboxRows(admin, id)).length, 1);
      assert.equal((await state(admin, id)).status, 'sent');
      await admin.query('delete from public.buyer_update_deliveries where request_id = $1', [w.requestId]);
    },
  },
  {
    name: 'a notice that fails is retried by the drain itself and sent once',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const { w, id } = await setup(admin, as);
      const control = { failInsert: true };
      const client = drainClient(admin, as, control);
      const first = await drainBuyerUpdateDeliveries(client, () => {});
      assert.equal(first.failed, 1);
      const waiting = await state(admin, id);
      assert.deepEqual([waiting.status, waiting.reason], ['queued', 'drain_error'], 'kept for another try, with a back-off');
      assert.equal((await outboxRows(admin, id)).length, 0);

      // Not due yet: the next drain leaves it alone.
      assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).claimed, 0);

      // Due, and the fault is gone: sent once; later drains add nothing.
      control.failInsert = false;
      await admin.query("update public.buyer_update_deliveries set not_before = now() - interval '1 minute' where id = $1", [id]);
      const second = await drainBuyerUpdateDeliveries(client, () => {});
      assert.equal(second.sent, 1);
      assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).claimed, 0);
      assert.equal((await outboxRows(admin, id)).length, 1);
      assert.equal((await state(admin, id)).status, 'sent');
      await admin.query('delete from public.buyer_update_deliveries where request_id = $1', [w.requestId]);
    },
  },
  {
    name: 'a notice that ran out of tries is re-queued by the ops statement, sent once, and a second re-queue sends nothing more',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const { w, id } = await setup(admin, as);
      await admin.query("update public.buyer_update_deliveries set status = 'failed', reason = 'drain_error', attempt_count = 5 where id = $1", [id]);
      const client = drainClient(admin, as, {});
      assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).claimed, 0, 'a failed notice is not drained');
      const requeue = (await svc(as, 'select public.ops_requeue_buyer_deliveries(false) as r')).rows[0].r;
      assert.equal(requeue.requeued, 1);
      assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).sent, 1);
      assert.equal((await outboxRows(admin, id)).length, 1);

      await svc(as, 'select public.ops_requeue_buyer_deliveries(false)');
      assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).claimed, 0);
      assert.equal((await outboxRows(admin, id)).length, 1, 'nothing is sent twice');
      await admin.query('delete from public.buyer_update_deliveries where request_id = $1', [w.requestId]);
    },
  },
  {
    name: 'every quiet-hours call in the delivery code passes the clock first, and the senders ask the one shared gate',
    async run() {
      const dir = join(repo, 'supabase/functions/process-jobs');
      let calls = 0;
      for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
        const src = readFileSync(join(dir, f), 'utf8');
        for (const m of src.matchAll(/(?:isInQuietHours|nextQuietHoursEnd)\(\s*([^,)]*)/g)) {
          calls += 1;
          assert.match(m[1], /^(new Date\(|now\b|nowDate)/, `${f}: first argument is "${m[1].trim()}", not a Date`);
        }
      }
      // The senders no longer compute the hours themselves: they ask the shared gate, which takes named arguments (migration 115).
      // Any direct call that is left must still pass the clock first.
      void calls;
      for (const f of ['buyer-deliveries.ts', 'booking-deliveries.ts']) {
        assert.match(readFileSync(join(dir, f), 'utf8'), /isHeldByQuietHours\(\{/, `${f} asks the shared gate`);
      }
    },
  },
  {
    name: 'one allowlist rule: the number the message goes to is compared by its digits, the same on the status, quote and offer paths',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries, } = await loadDrain();
      const { decideBuyerQuoteDelivery, decideSendGate } = await import(pathToFileURL(join(repo, 'supabase/functions/process-jobs/whatsapp-outbound-bundle.js')).href);
      // The quote decision used an exact string match. All of these are the same number to the send gate and now to it.
      for (const entry of ['2348012345678', '+234 801 234 5678', '+2348012345678', '234-801-234-5678']) {
        const d = decideBuyerQuoteDelivery({ lastInboundAt: new Date().toISOString(), whatsappEnabled: true, freeNudgeAvailable: false, liveEnabled: true, replyMode: 'allowlist', phoneE164: '+2348012345678', allowlist: new Set([entry]), quietHours: false });
        assert.notEqual(d.reason, 'not_allowlisted', `"${entry}" is the same number`);
      }
      assert.equal(decideBuyerQuoteDelivery({ lastInboundAt: null, whatsappEnabled: true, freeNudgeAvailable: false, liveEnabled: true, replyMode: 'allowlist', phoneE164: '+2348012345678', allowlist: new Set(['2348012345679']), quietHours: false }).reason, 'not_allowlisted', 'another number stays out');

      // The real drain: the identity phone is on the list in another format; the account phone on the profile is not on it.
      const saved = { live: process.env.WHATSAPP_LIVE_ENABLED, mode: process.env.WHATSAPP_REPLY_MODE, list: process.env.WHATSAPP_ALLOWLIST };
      try {
        process.env.WHATSAPP_LIVE_ENABLED = 'true';
        process.env.WHATSAPP_REPLY_MODE = 'allowlist';
        const { w, identityId, id } = await setup(admin, as);
        const phone = (await admin.query('select phone_e164 from public.whatsapp_identities where id = $1', [identityId])).rows[0].phone_e164;
        await admin.query("update public.profiles set phone_e164 = '+2340000000000' where id = $1", [w.buyer]);
        const client = drainClient(admin, as, {});
        const asOffer = async () => {
          await admin.query("update public.buyer_update_deliveries set milestone = 'vendor_offer', status = 'queued', not_before = null, claimed_at = null where id = $1", [id]);
        };
        const asStatus = async () => {
          await admin.query("update public.buyer_update_deliveries set milestone = 'booking_confirmed', status = 'queued', not_before = null, claimed_at = null where id = $1", [id]);
        };

        // On the list (digits only, no plus): the status notice is queued to the outbox, the offer is not turned away.
        process.env.WHATSAPP_ALLOWLIST = `+2349999999999 ${phone.replace('+', '')}`;
        await asStatus();
        assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).sent, 1);
        assert.equal((await state(admin, id)).status, 'sent');
        await admin.query('delete from public.whatsapp_outbox where idempotency_key like $1', [`buyer-status:%:${id}`]);
        await asOffer();
        await drainBuyerUpdateDeliveries(client, () => {});
        assert.notEqual((await state(admin, id)).reason, 'not_allowlisted', 'the offer path accepts the same number');

        // Not on the list: both paths say so, nothing is queued.
        process.env.WHATSAPP_ALLOWLIST = '2349999999999';
        await asStatus();
        await drainBuyerUpdateDeliveries(client, () => {});
        assert.deepEqual([(await state(admin, id)).status, (await state(admin, id)).reason], ['skipped', 'not_allowlisted']);
        await asOffer();
        await drainBuyerUpdateDeliveries(client, () => {});
        assert.deepEqual([(await state(admin, id)).status, (await state(admin, id)).reason], ['skipped', 'not_allowlisted']);
        assert.equal((await admin.query("select count(*)::int as n from public.whatsapp_outbox where idempotency_key like $1", [`%${id}%`])).rows[0].n, 0);
        await admin.query('delete from public.buyer_update_deliveries where request_id = $1', [w.requestId]);
      } finally {
        for (const [key, value] of [['WHATSAPP_LIVE_ENABLED', saved.live], ['WHATSAPP_REPLY_MODE', saved.mode], ['WHATSAPP_ALLOWLIST', saved.list]]) {
          if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
      }
    },
  },
  {
    name: 'push: a buyer with no subscription is skipped once; a server fault is retried with a back-off, becomes failed after 5 tries, and raises one alert an hour with the code only',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const env = { url: process.env.SUPABASE_URL, secret: process.env.CRON_SHARED_SECRET, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
      const realFetch = globalThis.fetch;
      const calls = [];
      let answer = { status: 200, body: { ok: true, sent: 0, removed: 0, failed: 0, subscriptionCount: 0 } };
      globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), headers: init?.headers ?? {} });
        return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
      };
      try {
        process.env.SUPABASE_URL = 'https://example.invalid';
        process.env.CRON_SHARED_SECRET = 'test-secret';
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
        const { w, id } = await setup(admin, as);
        const note = (await admin.query("insert into public.notifications (user_id, event_type, title, body, url) values ($1, 'first_quote', 't', 'b', '/app/') returning id", [w.buyer])).rows[0].id;
        const asPush = () => admin.query("update public.buyer_update_deliveries set channel = 'push', milestone = 'first_quote', notification_id = $2, status = 'queued', not_before = null, claimed_at = null, attempt_count = 0, reason = null where id = $1", [id, note]);
        const client = drainClient(admin, as, {});
        const alerts = async () => (await admin.query("select count(*)::int as n, min(body) as body from public.admin_notifications where dedupe_key like 'job-alert:buyer_push:%'")).rows[0];
        await admin.query("delete from public.admin_notifications where dedupe_key like 'job-alert:buyer_push:%'");

        // 1. No subscription: skipped once, never re-queued, no alert.
        await asPush();
        assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).skipped, 1);
        assert.deepEqual([(await state(admin, id)).status, (await state(admin, id)).reason], ['skipped', 'no_subscription']);
        assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).claimed, 0);
        assert.equal((await alerts()).n, 0);
        assert.match(String(calls[0].headers.authorization), /^Bearer /, 'the call carries an Authorization header for the gateway');
        assert.equal(calls[0].headers['x-askalert-cron-secret'], 'test-secret');

        // 2. A sent push.
        answer = { status: 200, body: { ok: true, sent: 1, removed: 0, failed: 0, subscriptionCount: 1 } };
        await asPush();
        assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).sent, 1);
        assert.equal((await state(admin, id)).reason, 'push_sent');

        // 3. Server fault: retried with a back-off, failed on the 5th try, one alert with the code only.
        answer = { status: 500, body: { error: 'vapid_not_configured' } };
        await asPush();
        for (let attempt = 1; attempt <= 5; attempt += 1) {
          const run = await drainBuyerUpdateDeliveries(client, () => {});
          assert.equal(run.failed, 1, `attempt ${attempt}`);
          const row = await state(admin, id);
          assert.equal(row.attempt_count, attempt);
          assert.equal(row.reason, 'push_failed');
          assert.equal(row.status, attempt < 5 ? 'queued' : 'failed', `after attempt ${attempt}`);
          if (attempt < 5) {
            assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).claimed, 0, 'not due yet: a back-off, not every minute');
            await admin.query("update public.buyer_update_deliveries set not_before = now() - interval '1 minute' where id = $1", [id]);
          }
        }
        assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).claimed, 0, 'a failed notice is left alone');
        const raised = await alerts();
        assert.equal(raised.n, 1, 'one alert an hour, however many tries');
        assert.match(raised.body, /vapid_not_configured/);

        // 4. A gateway refusal (no code in the body) is a server fault with a plain code.
        answer = { status: 401, body: { code: 401, message: 'Missing authorization header' } };
        await asPush();
        assert.equal((await drainBuyerUpdateDeliveries(client, () => {})).failed, 1);
        assert.equal((await admin.query("select count(*)::int as n from public.admin_notifications where dedupe_key like 'job-alert:buyer_push:http_401:%'")).rows[0].n, 1);
        assert.ok(!JSON.stringify((await admin.query("select body from public.admin_notifications where dedupe_key like 'job-alert:buyer_push:%'")).rows).includes('Missing authorization'), 'no text from the answer is kept');

        // 5. Only dead subscriptions, all removed by send-push: nothing to retry.
        answer = { status: 200, body: { ok: true, sent: 0, removed: 1, failed: 0, subscriptionCount: 1 } };
        await asPush();
        await drainBuyerUpdateDeliveries(client, () => {});
        assert.deepEqual([(await state(admin, id)).status, (await state(admin, id)).reason], ['skipped', 'subscription_removed']);

        // 6. send-push says the person's own push switch is off: pref_off, not no_subscription.
        answer = { status: 200, body: { ok: true, skipped: 'pref_off', sent: 0, failed: 0, subscriptionCount: 0 } };
        await asPush();
        await drainBuyerUpdateDeliveries(client, () => {});
        assert.deepEqual([(await state(admin, id)).status, (await state(admin, id)).reason], ['skipped', 'pref_off']);
        await admin.query("delete from public.admin_notifications where dedupe_key like 'job-alert:buyer_push:%'");
        await admin.query('delete from public.buyer_update_deliveries where request_id = $1', [w.requestId]);
      } finally {
        globalThis.fetch = realFetch;
        for (const [key, value] of [['SUPABASE_URL', env.url], ['CRON_SHARED_SECRET', env.secret], ['SUPABASE_SERVICE_ROLE_KEY', env.key]]) {
          if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
      }
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query('delete from public.buyer_update_deliveries');
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
