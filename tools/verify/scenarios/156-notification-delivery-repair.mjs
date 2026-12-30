import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'Notification delivery repair: every queued notice is claimed, stuck ones are re-queued without repeats, dead letters replay, failures raise an alert';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const ago = (interval) => `now() - interval '${interval}'`;

export const tests = [
  {
    name: 'the claim takes every queued push, WhatsApp and email notice, not only the four quote milestones',
    async run({ admin, as }) {
      const w = await world(admin, as);
      // Isolated: notices left queued by earlier scenarios would be claimed or counted here too.
      await admin.query('delete from public.buyer_update_deliveries');
      const ids = {};
      for (const [milestone, channel] of [['first_quote', 'push'], ['deal_agreed', 'email'], ['vendors_contacted', 'push'], ['booking_confirmed', 'whatsapp']]) {
        ids[milestone] = (await admin.query(
          `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body)
           values ($1, $2, $3, $4, 'queued', 't', 'b') returning id`, [w.requestId, w.buyer, milestone, channel])).rows[0].id;
      }
      const claimed = (await svc(as, 'select public.claim_buyer_update_deliveries(50) as r')).rows[0].r;
      const mine = claimed.filter((row) => row.request_id === w.requestId).map((row) => row.id);
      assert.deepEqual([...mine].sort(), Object.values(ids).sort());
      await admin.query('delete from public.buyer_update_deliveries where request_id = $1', [w.requestId]);
    },
  },
  {
    name: 'a failed or stuck notice is re-queued once; stale ones are skipped as expired when the WhatsApp window is closed; counts only',
    async run({ admin, as }) {
      const w = await world(admin, as);
      const sup = await createAdmin(admin, 'admin_super');
      const ops = await createAdmin(admin, 'admin_operations');
      // Isolated: notices left queued by earlier scenarios would be claimed or counted here too.
      await admin.query('delete from public.buyer_update_deliveries');
      const add = async (milestone, channel, status, reason, created) => (await admin.query(
        `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, reason, title, body, created_at)
         values ($1, $2, $3, $4, $5, $6, 't', 'b', ${created}) returning id`, [w.requestId, w.buyer, milestone, channel, status, reason])).rows[0].id;
      const rows = {
        recentFailed: await add('quotes_ready', 'push', 'failed', 'drain_error', ago('2 hours')),
        staleQueued: await add('deal_agreed', 'email', 'queued', null, ago('3 days')),
        staleFailed: await add('payment_due', 'push', 'failed', 'drain_error', ago('2 days')),
        freshQueued: await add('vendors_contacted', 'push', 'queued', null, ago('1 hour')),
        otherFailure: await add('first_quote', 'email', 'failed', 'no_identity', ago('1 hour')),
        tooOld: await add('first_quote', 'push', 'failed', 'drain_error', ago('10 days')),
      };
      // The same key already waits in the queue, so a failed twin must not become a second queued row.
      const waiting = await add('negotiation_update', 'push', 'queued', null, ago('30 minutes'));
      const twin = await add('negotiation_update', 'push', 'failed', 'drain_error', ago('3 hours'));
      const state = async () => Object.fromEntries((await admin.query('select id, status, reason from public.buyer_update_deliveries where request_id = $1', [w.requestId])).rows.map((r) => [r.id, `${r.status}:${r.reason ?? ''}`]));
      const before = await state();

      await assert.rejects(() => as(signedIn(ops.userId), (c) => c.query('select public.ops_requeue_buyer_deliveries(true)')), /permission_denied/);
      const dry = (await as(signedIn(sup.userId), (c) => c.query('select public.ops_requeue_buyer_deliveries(true) as r'))).rows[0].r;
      assert.equal(dry.dry_run, true);
      assert.deepEqual(await state(), before, 'a dry run changes nothing');
      assert.deepEqual(Object.keys(dry).sort(), ['considered', 'deduped', 'dry_run', 'expired', 'requeued']);

      const done = (await svc(as, 'select public.ops_requeue_buyer_deliveries(false) as r')).rows[0].r;
      const after = await state();
      assert.equal(after[rows.recentFailed], 'queued:requeued');
      assert.equal(after[rows.staleQueued], 'skipped:expired');
      assert.equal(after[rows.staleFailed], 'skipped:expired');
      assert.equal(after[rows.freshQueued], 'queued:');
      assert.equal(after[rows.otherFailure], 'failed:no_identity');
      assert.equal(after[rows.tooOld], 'failed:drain_error');
      assert.equal(after[waiting], 'queued:');
      assert.equal(after[twin], 'skipped:dedupe_queued');
      assert.equal(done.expired, 2);
      assert.equal(done.deduped, 1);
      assert.equal(done.requeued, 3);

      // Run again: nothing more happens, so nothing can be sent twice.
      const again = (await svc(as, 'select public.ops_requeue_buyer_deliveries(false) as r')).rows[0].r;
      assert.equal(again.expired, 0);
      assert.equal(again.deduped, 0);
      assert.deepEqual(await state(), after);

      // With the buyer's WhatsApp window open, an old failed notice is sent after all.
      await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())',
        [randomUUID(), `+2347${Math.floor(10000000 + Math.random() * 89999999)}`, `p156-${randomUUID()}`, w.buyer]);
      const late = await add('shortlist_ready', 'push', 'failed', 'drain_error', ago('2 days'));
      await svc(as, 'select public.ops_requeue_buyer_deliveries(false)');
      assert.equal((await state())[late], 'queued:requeued');
      await admin.query('delete from public.whatsapp_identities where user_id = $1', [w.buyer]);
      await admin.query('delete from public.buyer_update_deliveries where request_id = $1', [w.requestId]);
    },
  },
  {
    name: 'dead letters that died as unknown_job_type are replayed once, for the named types only',
    async run({ admin, as }) {
      const sup = await createAdmin(admin, 'admin_super');
      const dead = async (type, code) => (await admin.query(
        "insert into public.job_dead_letters (queue_name, job_id, payload, error_code, attempts) values ('askalert_jobs', 1, $1::jsonb, $2, 3) returning id",
        [JSON.stringify({ type, requestId: randomUUID(), idempotencyKey: `p156:${randomUUID()}` }), code])).rows[0].id;
      const a = await dead('request_nudge', 'unknown_job_type');
      const b = await dead('request_escalate', 'unknown_job_type');
      const other = await dead('request_nudge', 'job_error');
      const unnamed = await dead('p156_future_type', 'unknown_job_type');
      const queued = async () => Number((await admin.query("select count(*) as n from pgmq.q where message->>'type' in ('request_nudge', 'request_escalate')")).rows[0].n);
      const base = await queued();
      const left = async () => (await admin.query('select id from public.job_dead_letters where id = any($1::uuid[])', [[a, b, other, unnamed]])).rows.map((r) => r.id);

      const dry = (await as(signedIn(sup.userId), (c) => c.query("select public.ops_requeue_unknown_type_dead_letters(array['request_nudge', 'request_escalate'], true) as r"))).rows[0].r;
      assert.deepEqual(dry.by_type, { request_nudge: 1, request_escalate: 1 });
      assert.equal((await left()).length, 4);
      assert.equal(await queued(), base);

      const done = (await svc(as, "select public.ops_requeue_unknown_type_dead_letters(array['request_nudge', 'request_escalate'], false) as r")).rows[0].r;
      assert.equal(done.total, 2);
      assert.deepEqual((await left()).sort(), [other, unnamed].sort());
      assert.equal(await queued(), base + 2);
      const second = (await svc(as, "select public.ops_requeue_unknown_type_dead_letters(array['request_nudge', 'request_escalate'], false) as r")).rows[0].r;
      assert.equal(second.total, 0);
      assert.equal(await queued(), base + 2);
      await admin.query('delete from public.job_dead_letters where id = any($1::uuid[])', [[other, unnamed]]);
      await admin.query("delete from pgmq.q where message->>'type' in ('request_nudge', 'request_escalate')");
    },
  },
  {
    name: 'a queue or drain failure raises one admin alert with the queue name and error code only',
    async run({ admin, as }) {
      await admin.query("delete from public.admin_notifications where dedupe_key like 'job-alert:p156queue:%'");
      assert.equal((await svc(as, "select public.ops_raise_job_alert('p156queue', 'unknown_job_type') as r")).rows[0].r, true);
      assert.equal((await svc(as, "select public.ops_raise_job_alert('p156queue', 'unknown_job_type') as r")).rows[0].r, false, 'a repeat in the same hour does not flood');
      const rows = (await admin.query("select severity, title, body, entity_type, entity_id, type from public.admin_notifications where dedupe_key like 'job-alert:p156queue:%'")).rows;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].severity, 'critical');
      assert.match(rows[0].body, /^2 times\. First .* Code: p156queue\/unknown_job_type\.$/);
      assert.equal(rows[0].entity_id, 'p156queue');
      await assert.rejects(() => as({ role: 'authenticated', sub: randomUUID() }, (c) => c.query("select public.ops_raise_job_alert('x', 'y')")), /service_role_only|permission denied/);
      await admin.query("delete from public.admin_notifications where dedupe_key like 'job-alert:p156queue:%'");
    },
  },
  {
    name: 'migration 96 rolls back to the four-milestone claim and applies again',
    async run({ admin, as }) {
      const exists = async (sig) => (await admin.query('select to_regprocedure($1) is not null as e', [sig])).rows[0].e;
      await admin.query(read('rollbacks', '20261211000096_notification_delivery_repair.down.sql'));
      assert.equal(await exists('public.ops_requeue_buyer_deliveries(boolean)'), false);
      assert.equal(await exists('public.ops_requeue_unknown_type_dead_letters(text[], boolean)'), false);
      assert.equal(await exists('public.ops_raise_job_alert(text, text)'), false);
      const old = (await admin.query("select pg_get_functiondef('public.claim_buyer_update_deliveries(integer)'::regprocedure) as d")).rows[0].d;
      assert.match(old, /'first_quote', 'quotes_ready', 'shortlist_ready', 'negotiation_update'/);
      await admin.query(read('migrations', '20261211000096_notification_delivery_repair.sql'));
      const next = (await admin.query("select pg_get_functiondef('public.claim_buyer_update_deliveries(integer)'::regprocedure) as d")).rows[0].d;
      assert.doesNotMatch(next, /'first_quote', 'quotes_ready'/);
      assert.equal(await exists('public.ops_requeue_buyer_deliveries(boolean)'), true);
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
