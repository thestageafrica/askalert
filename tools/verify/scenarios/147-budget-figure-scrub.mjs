import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, makeWorld, addQuote, choose } from '../p13x-fixtures.mjs';

export const title = "Migration 86: the buyer's figure itself is found and hidden, without the word budget";

/** ₦45,000 in every common written form. */
const FORMS = ['45000', '45,000', '45 000', '45k', '45 thousand', '₦45,000', 'N45,000', 'NGN 45000', '₦45,000.00'];
const LINE = FORMS.map((f) => `ok ${f} then`).join('; ');
const LEFT = /(?<![0-9])(45[ ,]?000|45 ?k\b|45 thousand|4500000)/i;
const q = (admin, sql, params) => admin.query(sql, params).then((r) => r.rows);

export const tests = [
  {
    name: 'every format is hidden; other figures, ids and dates are not',
    async run({ admin }) {
      for (const form of FORMS) {
        const [{ r }] = await q(admin, 'select public.budget_figure_hide_text($1, array[45000]::bigint[]) as r', [`pay ${form} now`]);
        assert.ok(!LEFT.test(r), `${form} -> ${r}`);
      }
      const keep = 'code 145000, 450000, 45,0001, 2045k, ref A45000b, 45 km, 12,45,000';
      const [{ r }] = await q(admin, 'select public.budget_figure_hide_text($1, array[45000]::bigint[]) as r', [keep]);
      assert.equal(r, keep);
      const [{ m }] = await q(admin, 'select public.budget_figure_hide_text($1, array[1500000]::bigint[]) as m', ['1.5m or 1.5 million']);
      assert.equal(m, '[amount hidden] or [amount hidden]');
    },
  },
  {
    name: 'planted leaks on every surface are counted, scrubbed and rechecked; own price and sent messages are left',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await makeWorld(ctx, { budgetMax: 4_500_000 });
      const quote = await addQuote(ctx, w, { type: 'fixed', amount: 3_000_000 });
      await choose(ctx, w, quote);
      const vendorUser = quote.vendor;
      const userId = vendorUser.id ?? vendorUser.sub ?? vendorUser.userId;
      const [lead] = await q(admin, 'select id, vendor_profile_id from public.vendor_leads where id = $1', [quote.leadId]);
      await admin.query('delete from public.budget_scrub86_backup');

      // Lead row: written past the trigger, as an old row would be.
      await admin.query('alter table public.vendor_leads disable trigger vendor_leads_strip_budget');
      await admin.query('update public.vendor_leads set payload = payload || $2::jsonb where id = $1', [lead.id, JSON.stringify({ summary: LINE, note: 45000 })]);
      await admin.query('alter table public.vendor_leads enable trigger vendor_leads_strip_budget');
      await admin.query('alter table public.requests disable trigger user');
      await admin.query('update public.requests set need_payload = need_payload || $2::jsonb where id = $1', [w.created.request_id, JSON.stringify({ summary: LINE, summaryAuto: false })]);
      await admin.query('alter table public.requests enable trigger user');
      const [note] = await q(admin,
        `insert into public.notifications (user_id, event_type, title, body, url) values ($1, 'p147', 'New lead', $2, $3) returning id`,
        [userId, 'They can pay 45k', `/vendor/leads/?lead=${lead.id}`]);
      const identity = randomUUID();
      const phone = `+2348${Math.floor(10000000 + Math.random() * 89999999)}`;
      await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash) values ($1, $2, $3)', [identity, phone, `p147-${identity}`]);
      await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now())', [lead.vendor_profile_id, identity]);
      for (const [status, key] of [['queued', `vendor-lead:p147:${lead.id}`], ['sent', `p147-sent:${lead.id}`]]) {
        await admin.query('insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, $4)',
          [identity, key, JSON.stringify({ body: 'Up to N45,000', leadId: lead.id }), status]);
      }

      const [{ r: result }] = await q(admin, 'select public.budget_figure_scrub() as r');
      const count = (list, surface, kind) => Number(list.find((x) => x.surface === surface && x.kind === kind)?.rows ?? 0);
      for (const surface of ['lead', 'request_summary', 'notification', 'whatsapp']) {
        assert.ok(count(result.before, surface, 'to_scrub') >= 1, `${surface} found: ${JSON.stringify(result.before)}`);
      }
      assert.ok(count(result.before, 'whatsapp', 'already_sent') >= 1);
      assert.equal(result.after.filter((x) => x.kind === 'to_scrub').length, 0, JSON.stringify(result.after));
      assert.ok(count(result.after, 'whatsapp', 'already_sent') >= 1, 'a sent message stays counted');

      const [{ payload }] = await q(admin, 'select payload from public.vendor_leads where id = $1', [lead.id]);
      assert.ok(!LEFT.test(JSON.stringify(payload)), JSON.stringify(payload));
      const [{ body }] = await q(admin, 'select body from public.notifications where id = $1', [note.id]);
      assert.equal(body, 'They can pay [amount hidden]');
      const seen = (await call(as, vendorUser, 'select public.vendor_get_lead($1) as r', [quote.leadId])).rows;
      assert.ok(!LEFT.test(JSON.stringify(seen)), JSON.stringify(seen));

      // New text is hidden as it is written.
      await admin.query('update public.requests set need_payload = need_payload || $2::jsonb where id = $1', [w.created.request_id, JSON.stringify({ summary: 'Sink leaking, I have 45k', summaryAuto: false })]);
      const [{ s }] = await q(admin, `select need_payload->>'summary' as s from public.requests where id = $1`, [w.created.request_id]);
      assert.equal(s, 'Sink leaking, I have [amount hidden]');
      await admin.query("delete from public.notifications where event_type = 'p147'");
      await admin.query("delete from public.whatsapp_outbox where idempotency_key like '%p147%'");
    },
  },
  {
    name: "a figure equal to the vendor's own price is their price, not a leak",
    async run(ctx) {
      const { admin } = ctx;
      const w = await makeWorld(ctx, { budgetMax: 4_500_000 });
      const quote = await addQuote(ctx, w, { type: 'fixed', amount: 4_500_000 });
      await admin.query('update public.vendor_leads set payload = payload || $2::jsonb where id = $1', [quote.leadId, JSON.stringify({ summary: 'Your price 45,000' })]);
      const [{ payload }] = await q(admin, 'select payload from public.vendor_leads where id = $1', [quote.leadId]);
      assert.equal(payload.summary, 'Your price 45,000');
    },
  },
  {
    name: 'a signed-in user cannot run the scan or the scrub',
    async run(ctx) {
      const w = await makeWorld(ctx, { budgetMax: 4_500_000 });
      await assert.rejects(call(ctx.as, w.buyer, 'select * from public.budget_figure_report()'), /permission denied/);
      await assert.rejects(call(ctx.as, w.buyer, 'select public.budget_figure_scrub()'), /permission denied/);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
