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
    name: 'every quiet-hours call in the delivery code passes the clock first',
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
      assert.ok(calls >= 2, 'the check saw the calls');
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
