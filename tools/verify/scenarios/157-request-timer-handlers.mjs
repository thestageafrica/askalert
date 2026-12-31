import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'Request timers: escalate alerts an admin once, nudge tells the buyer in the app once, both skip when a quote exists or the request is closed';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

async function openRequest(admin, as) {
  const w = await world(admin, as);
  await admin.query("update public.requests set status = 'active' where id = $1", [w.requestId]);
  await admin.query('delete from public.admin_notifications where dedupe_key = $1', [`request-escalate:${w.requestId}`]);
  await admin.query("delete from public.notifications where data->>'request_id' = $1 and data->>'milestone' = 'no_quotes_yet'", [w.requestId]);
  return w;
}
const escalate = async (as, id) => (await svc(as, 'select public.request_run_escalate($1) as r', [id])).rows[0].r;
const nudge = async (as, id) => (await svc(as, 'select public.request_run_nudge($1) as r', [id])).rows[0].r;
const alerts = async (admin, id) => (await admin.query('select title, body, severity from public.admin_notifications where dedupe_key = $1', [`request-escalate:${id}`])).rows;
const notices = async (admin, id) => (await admin.query("select title, body, event_type from public.notifications where data->>'request_id' = $1 and data->>'milestone' = 'no_quotes_yet'", [id])).rows;

export const tests = [
  {
    name: 'escalate raises one admin alert with the request id, category and area only, and a retry adds nothing',
    async run({ admin, as }) {
      const w = await openRequest(admin, as);
      assert.equal((await escalate(as, w.requestId)).reason, 'raised');
      const rows = await alerts(admin, w.requestId);
      assert.equal(rows.length, 1);
      assert.match(rows[0].body, new RegExp(`^Request ${w.requestId} \\(.+, .+\\) has no quote after 6 hours\\.$`));
      assert.ok(!/P144|budget|₦|\+234/.test(rows[0].body), 'no buyer, vendor or budget detail');
      assert.equal((await escalate(as, w.requestId)).reason, 'already_raised');
      assert.equal((await alerts(admin, w.requestId)).length, 1);
    },
  },
  {
    name: 'nudge tells the buyer once in the app, with the agreed words, and sends nothing to WhatsApp, push or email',
    async run({ admin, as }) {
      const w = await openRequest(admin, as);
      const deliveriesBefore = Number((await admin.query('select count(*) as n from public.buyer_update_deliveries where request_id = $1', [w.requestId])).rows[0].n);
      const outboxBefore = Number((await admin.query('select count(*) as n from public.whatsapp_outbox')).rows[0].n);
      assert.equal((await nudge(as, w.requestId)).reason, 'sent');
      const rows = await notices(admin, w.requestId);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].body, 'No quotes yet. You can wait a bit longer or edit your request.');
      assert.equal(Number((await admin.query('select count(*) as n from public.buyer_update_deliveries where request_id = $1', [w.requestId])).rows[0].n), deliveriesBefore);
      assert.equal(Number((await admin.query('select count(*) as n from public.whatsapp_outbox')).rows[0].n), outboxBefore);
      assert.equal((await nudge(as, w.requestId)).reason, 'already_sent');
      assert.equal((await notices(admin, w.requestId)).length, 1, 'a retry adds nothing');
    },
  },
  {
    name: 'both skip when a quote exists',
    async run({ admin, as }) {
      const w = await openRequest(admin, as);
      await admin.query('update public.vendor_leads set mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1) where id = $2', [w.requestId, w.leadId]);
      await svc(as, "select public.vendor_send_quote_internal($1, 'custom', 4500000, '{}'::jsonb, '', null, 48, 'system', null)", [w.leadId]);
      assert.equal((await escalate(as, w.requestId)).reason, 'not_needed');
      assert.equal((await nudge(as, w.requestId)).reason, 'not_needed');
      assert.equal((await alerts(admin, w.requestId)).length, 0);
      assert.equal((await notices(admin, w.requestId)).length, 0);
    },
  },
  {
    name: 'both skip when the request is closed or cancelled',
    async run({ admin, as }) {
      for (const status of ['closed', 'cancelled']) {
        const w = await openRequest(admin, as);
        await admin.query('update public.requests set status = $2 where id = $1', [w.requestId, status]);
        assert.equal((await escalate(as, w.requestId)).reason, 'not_needed', status);
        assert.equal((await nudge(as, w.requestId)).reason, 'not_needed', status);
        assert.equal((await alerts(admin, w.requestId)).length, 0);
        assert.equal((await notices(admin, w.requestId)).length, 0);
      }
    },
  },
  {
    name: 'a missing request is ignored and the functions are for the service role only',
    async run({ as }) {
      assert.equal((await escalate(as, '00000000-0000-4000-8000-000000000157')).reason, 'no_request');
      await assert.rejects(() => as({ role: 'authenticated', sub: '00000000-0000-4000-8000-000000000157' }, (c) => c.query("select public.request_run_nudge('00000000-0000-4000-8000-000000000157')")), /service_role_only|permission denied/);
    },
  },
  {
    name: 'migration 98 rolls back and applies again',
    async run({ admin }) {
      const exists = async (sig) => (await admin.query('select to_regprocedure($1) is not null as e', [sig])).rows[0].e;
      await admin.query(read('rollbacks', '20261211000098_request_timer_handlers.down.sql'));
      assert.equal(await exists('public.request_run_escalate(uuid)'), false);
      assert.equal(await exists('public.request_run_nudge(uuid)'), false);
      await admin.query(read('migrations', '20261211000098_request_timer_handlers.sql'));
      assert.equal(await exists('public.request_run_escalate(uuid)'), true);
    },
  },
  {
    name: 'the dispatcher calls these two functions for the two job types and acknowledges after',
    async run() {
      const src = readFileSync(join(repo, 'supabase', 'functions', 'process-jobs', 'index.ts'), 'utf8');
      assert.match(src, /jobType === 'request_escalate' \? 'request_run_escalate' : 'request_run_nudge'/);
      assert.ok(!/job_type_not_implemented/.test(src), 'the acknowledge-only stub is gone');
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
