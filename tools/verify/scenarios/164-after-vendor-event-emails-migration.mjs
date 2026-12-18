import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createVendor } from '../helpers.mjs';
import { JOB, call, makeWorld, seedLead } from '../p13x-fixtures.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'After migration 105: the vendor offer notice, the per-vendor queue index and the quote terms trigger still work, and 105 touches none of their functions';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (name) => readFileSync(join(repo, 'supabase', 'migrations', name), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const FUNCTIONS_105_REPLACES = ['set_notification_setting', 'claim_vendor_status_emails', 'buyer_milestone_copy'];
const FUNCTIONS_105_MUST_NOT_REPLACE = [
  'request_events_buyer_fanout', 'buyer_fanout_milestone', 'buyer_fanout_vendor_offer', 'claim_buyer_update_deliveries',
  'finish_buyer_update_delivery', 'quotes_terms_follow_breakdown', 'vendor_revise_quote', 'vendor_send_quote_internal',
];


// world() publishes a throwaway catalog. Leave the live catalog as it was, or later scenarios lose their categories.
const cleanupWorld = async (admin) => {
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
  await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
  await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
};
const cleaned = (tests) => tests.map((t) => ({ ...t, run: async (ctx) => { try { return await t.run(ctx); } finally { await cleanupWorld(ctx.admin); } } }));

const allTests = [
  {
    name: '105 replaces only set_notification_setting, claim_vendor_status_emails and buyer_milestone_copy (each last changed before migration 97) and none of the fan-out, queue or quote functions',
    async run() {
      const sql = read('20261211000105_vendor_event_emails_and_links.sql');
      const replaced = [...sql.matchAll(/create or replace function public\.([a-z_0-9]+)/g)].map((m) => m[1]);
      for (const name of FUNCTIONS_105_REPLACES) assert.ok(replaced.includes(name), name);
      for (const name of FUNCTIONS_105_MUST_NOT_REPLACE) assert.ok(!replaced.includes(name), `${name} must not be replaced by 105`);
      // Each replaced function was last written before 97, so 105 starts from its latest body.
      const later = ['set_notification_setting', 'claim_vendor_status_emails', 'buyer_milestone_copy'];
      const dir = join(repo, 'supabase', 'migrations');
      const { readdirSync } = await import('node:fs');
      for (const file of readdirSync(dir).filter((n) => n >= '20261211000096_' && n < '20261211000105_')) {
        const text = readFileSync(join(dir, file), 'utf8');
        for (const name of later) assert.ok(!new RegExp(`function public\\.${name}\\b`).test(text), `${file} changes ${name}`);
      }
    },
  },
  {
    name: 'a vendor quote still gives the buyer one offer notice (in-app, push, WhatsApp; email only from the second offer on), the per-vendor index allows one waiting notice per vendor, and no vendor email is queued for the buyer',
    async run({ admin, as }) {
      await admin.query(read('20261211000100_vendor_offer_notice.sql'));
      await admin.query(read('20261211000105_vendor_event_emails_and_links.sql'));
      await admin.query(read('20261211000106_vendor_offer_email.sql'));
      const w = await world(admin, as);
      await admin.query('delete from public.buyer_update_deliveries');
      await admin.query("update public.requests set status = 'active' where id = $1", [w.requestId]);
      await admin.query('update public.vendor_leads set mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1) where id = $2', [w.requestId, w.leadId]);
      const send = (amount) => svc(as, "select public.vendor_send_quote_internal($1, 'custom', $2, '{}'::jsonb, '', null, 48, 'system', null) as r", [w.leadId, amount]);
      await send(4500000);
      const rows = (await admin.query("select channel, status from public.buyer_update_deliveries where request_id = $1 and milestone = 'vendor_offer' order by channel", [w.requestId])).rows;
      assert.deepEqual(rows.map((r) => `${r.channel}:${r.status}`), ['email:skipped', 'in_app:sent', 'push:queued', 'whatsapp:queued']);
      assert.equal((await admin.query("select reason from public.buyer_update_deliveries where request_id = $1 and milestone = 'vendor_offer' and channel = 'email'", [w.requestId])).rows[0].reason, 'first_quote_email', 'the first offer keeps its first_quote email');
      const quoteId = (await admin.query('select id from public.quotes where request_id = $1 limit 1', [w.requestId])).rows[0].id;
      await admin.query("update public.buyer_update_deliveries set created_at = created_at - interval '11 minutes' where request_id = $1 and milestone = 'vendor_offer'", [w.requestId]);
      await svc(as, "select public.request_record_event($1, 'quote_received', 'app', $2, $3::jsonb)",
        [w.requestId, w.vendor.userId, JSON.stringify({ quoteId, leadId: w.leadId, kind: 'custom', amountMinor: 4200000, updated: true, revision: 2 })]);
      const em = (await admin.query("select status, body from public.buyer_update_deliveries where request_id = $1 and milestone = 'vendor_offer' and channel = 'email' order by created_at", [w.requestId])).rows;
      assert.deepEqual(em.map((r) => r.status), ['skipped', 'queued'], 'an updated quote queues its own email');
      assert.match(em[1].body, /^Updated quote from/);
      assert.ok(!/budget|\+234|@/i.test(em[1].body), 'no contact detail or budget');
      const [v1, v2] = [randomUUID(), randomUUID()];
      const add = (vendor, body) => admin.query(
        `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body, payload)
         values ($1, $2, 'vendor_offer', 'whatsapp', 'queued', 't', $3, $4::jsonb)`, [w.requestId, w.buyer, body, JSON.stringify({ vendorProfileId: vendor })]);
      await admin.query("delete from public.buyer_update_deliveries where milestone = 'vendor_offer'");
      await add(v1, 'one');
      await add(v2, 'two');
      await assert.rejects(() => add(v1, 'again'), /unique|duplicate/i, 'the per-vendor queue index still allows one waiting notice per vendor');
      const mine = (await admin.query("select e.kind, n.event_type, n.mode, n.url from public.vendor_status_emails e join public.notifications n on n.id = e.notification_id where e.user_id = $1", [w.buyer])).rows;
      assert.deepEqual(mine, [], 'a buyer notice is never queued as a vendor email');
      await admin.query('delete from public.buyer_update_deliveries');
    },
  },
  {
    name: 'a revised quote still replaces its terms (migration 104 trigger) with 105 applied',
    async run(ctx) {
      await ctx.admin.query(read('20261211000104_quote_terms_follow_revision.sql'));
      await ctx.admin.query(read('20261211000105_vendor_event_emails_and_links.sql'));
      const wd = await makeWorld(ctx);
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const leadId = await seedLead(ctx.admin, wd.created, vendor.profileId);
      const first = { lines: [{ name: 'Labour', amount_minor: JOB }], conditions: 'materials included', includesMaterials: true, earliestAvailability: 'tomorrow' };
      const sent = (await call(ctx.as, vendor, "select public.vendor_send_quote($1, 'custom', $2, $3::jsonb, '', null, 48, 'app') as r", [leadId, JOB, JSON.stringify(first)])).rows[0].r;
      await call(ctx.as, vendor, "select public.vendor_revise_quote($1, $2, $3::jsonb, '', 'app') as r", [sent.quote_id, JOB + 100, JSON.stringify({ lines: [{ name: 'Labour', amount_minor: JOB + 100 }], conditions: 'new terms' })]);
      const row = (await ctx.admin.query('select conditions, includes_materials from public.quotes where id = $1', [sent.quote_id])).rows[0];
      assert.deepEqual(row, { conditions: 'new terms', includes_materials: null });
    },
  },
];
export const tests = cleaned(allTests);
