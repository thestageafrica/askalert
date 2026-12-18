import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createVendor } from '../helpers.mjs';
import {
  FEE, JOB, addQuote, call, inspectionBookingWithFeePaid, makeWorld, seedLead, sendJobPrice, visitDone,
} from '../p13x-fixtures.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');

export const title = 'Quote unification: lead status rule, one job price and one inspection offer per lead, updates, lines';

const leadStatus = async (admin, id) => (await admin.query('select status from public.vendor_leads where id = $1', [id])).rows[0].status;
const send = (as, vendor, leadId, kind, amount, breakdown = {}, hours = 48) =>
  call(as, vendor, `select public.vendor_send_quote($1, $2, $3, $4::jsonb, '', null, $5, 'app') as r`, [leadId, kind, amount, JSON.stringify(breakdown), hours]).then((r) => r.rows[0].r);

async function vendorWithLead(ctx, world) {
  const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
  const leadId = await seedLead(ctx.admin, world.created, vendor.profileId);
  return { vendor, leadId };
}

export const tests = [
  {
    name: 'any new quote, from any channel, moves a new lead to quoted',
    async run(ctx) {
      const world = await makeWorld(ctx);
      const web = await vendorWithLead(ctx, world);
      assert.equal(await leadStatus(ctx.admin, web.leadId), 'sent');
      await send(ctx.as, web.vendor, web.leadId, 'custom', JOB, { lines: [{ name: 'Labour', amount_minor: JOB }], validHours: 48 });
      assert.equal(await leadStatus(ctx.admin, web.leadId), 'quoted', 'web job price');

      // WhatsApp inspection offer: the path that left the lead as new before.
      const wa = await vendorWithLead(ctx, world);
      await ctx.admin.query("update public.vendor_leads set status = 'viewed' where id = $1", [wa.leadId]);
      await ctx.admin.query(
        `select public.vendor_send_quote_internal($1, 'inspection_offer', $2, '{"visitAt":"2030-01-01T09:00:00Z"}'::jsonb, '', null, 48, 'whatsapp', $3)`,
        [wa.leadId, FEE, wa.vendor.userId],
      );
      assert.equal(await leadStatus(ctx.admin, wa.leadId), 'quoted', 'whatsapp inspection offer');

      // Even if some caller forgot to set it, the rule sits in the database.
      await ctx.admin.query("update public.vendor_leads set status = 'sent' where id = $1", [web.leadId]);
      await call(ctx.as, web.vendor, "select public.vendor_revise_quote((select id from public.quotes where lead_id = $1), $2, $3::jsonb, '', 'app')", [
        web.leadId, JOB + 100000, JSON.stringify({ lines: [{ name: 'Labour', amount_minor: JOB + 100000 }] }),
      ]);
      assert.equal(await leadStatus(ctx.admin, web.leadId), 'quoted', 'a revised quote');
    },
  },
  {
    name: 'the rule never moves a lead backwards, and a booking job price sets quoted only on a new lead',
    async run(ctx) {
      const world = await makeWorld(ctx, { policy: 'optional' });
      for (const status of ['questioned', 'declined', 'expired', 'withdrawn']) {
        const { leadId } = await vendorWithLead(ctx, world);
        await ctx.admin.query('update public.vendor_leads set status = $2 where id = $1', [leadId, status]);
        await ctx.admin.query('select public.vendor_lead_mark_quoted($1)', [leadId]);
        assert.equal(await leadStatus(ctx.admin, leadId), status, `${status} stays`);
      }
      const made = await inspectionBookingWithFeePaid(ctx, world);
      await visitDone(ctx, made.vendor, made.bookingId);
      const lead = made.quote.leadId;
      await ctx.admin.query("update public.vendor_leads set status = 'viewed' where id = $1", [lead]);
      await sendJobPrice(ctx, made.vendor, made.bookingId, JOB);
      assert.equal(await leadStatus(ctx.admin, lead), 'quoted', 'a job price on a new lead sets quoted');
      await ctx.admin.query("update public.vendor_leads set status = 'declined' where id = $1", [lead]);
      await sendJobPrice(ctx, made.vendor, made.bookingId, JOB + 100000).catch(() => undefined);
      assert.equal(await leadStatus(ctx.admin, lead), 'declined', 'a later job price does not move it back');
    },
  },
  {
    name: 'one job price and one inspection offer per lead: both can be open, a second of the same kind is refused',
    async run(ctx) {
      const world = await makeWorld(ctx);
      const { vendor, leadId } = await vendorWithLead(ctx, world);
      const offer = await send(ctx.as, vendor, leadId, 'inspection_offer', FEE, { visitAt: '2030-01-01T09:00:00Z', validHours: 48 });
      const price = await send(ctx.as, vendor, leadId, 'custom', JOB, { lines: [{ name: 'Labour', amount_minor: JOB }], validHours: 48 });
      assert.notEqual(offer.quote_id, price.quote_id);
      await assert.rejects(() => send(ctx.as, vendor, leadId, 'custom', JOB + 1, {}), /quote_already_open/);
      await assert.rejects(() => send(ctx.as, vendor, leadId, 'inspection_offer', FEE, {}), /quote_already_open/);
    },
  },
  {
    name: 'lines: contact details are hidden, the total must match, old quotes without lines are untouched',
    async run(ctx) {
      const world = await makeWorld(ctx);
      const { vendor, leadId } = await vendorWithLead(ctx, world);
      await assert.rejects(
        () => send(ctx.as, vendor, leadId, 'custom', 1000, { lines: [{ name: 'A', amount_minor: 400 }, { name: 'B', amount_minor: 500 }] }),
        /quote_lines_total_mismatch/,
      );
      const sent = await send(ctx.as, vendor, leadId, 'custom', 150000, {
        lines: [{ name: 'Call me on 08031234567', amount_minor: 100000 }, { name: 'Parts', amount_minor: 50000 }],
        validHours: 72,
      }, 72);
      const row = (await ctx.admin.query('select breakdown, valid_until, created_at from public.quotes where id = $1', [sent.quote_id])).rows[0];
      assert.ok(!JSON.stringify(row.breakdown).includes('08031234567'), 'no phone number in a line');
      assert.equal(row.breakdown.lines.length, 2);
      const hours = (new Date(row.valid_until) - new Date(row.created_at)) / 3_600_000;
      assert.ok(hours > 71 && hours < 73, `validity follows the hours chosen, got ${hours}`);

      // The older shapes still insert and still read.
      const old = await vendorWithLead(ctx, world);
      const oldQuote = await send(ctx.as, old.vendor, old.leadId, 'custom', 4500000, { labour: 4500000 });
      const stored = (await ctx.admin.query('select breakdown from public.quotes where id = $1', [oldQuote.quote_id])).rows[0].breakdown;
      assert.deepEqual(stored, { labour: 4500000 });
    },
  },
  {
    name: 'WhatsApp inspection offer, then a web quote, then a revision, then the buyer view',
    async run(ctx) {
      const world = await makeWorld(ctx);
      const { vendor, leadId } = await vendorWithLead(ctx, world);

      await ctx.admin.query(
        `select public.vendor_send_quote_internal($1, 'inspection_offer', $2, '{"visitAt":"2030-01-01T09:00:00Z"}'::jsonb, '', null, 48, 'whatsapp', $3)`,
        [leadId, FEE, vendor.userId],
      );
      assert.equal(await leadStatus(ctx.admin, leadId), 'quoted', 'quoted after the WhatsApp inspection offer');

      const first = await send(ctx.as, vendor, leadId, 'custom', 150000, {
        lines: [{ name: 'Labour', amount_minor: 100000 }, { name: 'Parts', amount_minor: 50000 }], validHours: 48,
      });
      await call(ctx.as, vendor, "select public.vendor_revise_quote($1, $2, $3::jsonb, 'Parts now included', 'app')", [
        first.quote_id, 170000, JSON.stringify({ lines: [{ name: 'Labour', amount_minor: 100000 }, { name: 'Parts', amount_minor: 70000 }], validHours: 24 }),
      ]);

      // Buyer view: both quotes are there, the job price is on revision 2 with its lines.
      const detail = (await call(ctx.as, world.buyer, 'select public.buyer_get_request($1) as r', [world.created.request_id])).rows[0].r;
      const quotes = detail.quotes ?? [];
      assert.equal(quotes.length, 2, 'the buyer sees the inspection offer and the job price');
      const price = quotes.find((q) => q.kind !== 'inspection_offer');
      const insp = quotes.find((q) => q.kind === 'inspection_offer');
      assert.equal(price.revision, 2);
      assert.equal(price.amount_minor, 170000);
      assert.equal(price.breakdown.lines.length, 2);
      assert.equal(insp.amount_minor, FEE);

      // Timeline: one "received" for each kind, and the revision reads as an update.
      const timeline = (await call(ctx.as, world.buyer, 'select public.buyer_list_request_timeline($1) as r', [world.created.request_id])).rows[0].r;
      const labels = timeline.events.map((e) => e.label).filter((l) => /^(Quote|Inspection offer)/.test(l));
      assert.deepEqual(labels.sort(), ['Inspection offer received', 'Quote received', 'Quote updated']);
      assert.equal(labels.filter((l) => l === 'Quote received').length, 1, 'never two "Quote received" for one quote');
    },
  },
  {
    name: 'a quote updated twice does not ping the buyer again',
    async run(ctx) {
      const world = await makeWorld(ctx);
      const { vendor, leadId } = await vendorWithLead(ctx, world);
      const sent = await send(ctx.as, vendor, leadId, 'custom', JOB, { lines: [{ name: 'Labour', amount_minor: JOB }] });
      const count = async () => Number((await ctx.admin.query('select count(*) from public.notifications where user_id = $1 and coalesce(data->>\'milestone\', \'\') <> \'vendor_offer\'', [world.buyer])).rows[0].count);
      const before = await count();
      await call(ctx.as, vendor, "select public.vendor_revise_quote($1, $2, $3::jsonb, '', 'app')", [sent.quote_id, JOB + 1, JSON.stringify({ lines: [{ name: 'Labour', amount_minor: JOB + 1 }] })]);
      // The vendor_offer notice (migration 100) announces an update; first_quote and quotes_ready must not start again.
      assert.equal(await count(), before, 'an update starts no first_quote or quotes_ready notice');
      const started = await ctx.admin.query("select count(*)::int as n from public.notifications where user_id = $1 and data->>'milestone' in ('first_quote', 'quotes_ready')", [world.buyer]);
      assert.equal(started.rows[0].n, 1, 'only the first quote started first_quote');
    },
  },
  {
    name: 'migration 97 rolls back with data in place (blocked while a lead holds two open quotes), and applies again',
    async run(ctx) {
      const { admin } = ctx;
      const up = read('migrations', '20261211000097_quote_unification.sql');
      const down = read('rollbacks', '20261211000097_quote_unification.down.sql');
      const world = await makeWorld(ctx);
      const { vendor, leadId } = await vendorWithLead(ctx, world);
      const offer = await send(ctx.as, vendor, leadId, 'inspection_offer', FEE, { visitAt: '2030-01-01T09:00:00Z', validHours: 48 });
      const price = await send(ctx.as, vendor, leadId, 'custom', 150000, { lines: [{ name: 'Labour', amount_minor: 100000 }, { name: 'Parts', amount_minor: 50000 }], validHours: 48 });
      await call(ctx.as, vendor, "select public.vendor_revise_quote($1, $2, $3::jsonb, 'Parts up', 'app')", [
        price.quote_id, 170000, JSON.stringify({ lines: [{ name: 'Labour', amount_minor: 100000 }, { name: 'Parts', amount_minor: 70000 }] })]);
      const exists = async (sql) => (await admin.query(sql)).rows[0].f;
      const timeline = async () => (await call(ctx.as, world.buyer, 'select public.buyer_list_request_timeline($1) as r', [world.created.request_id])).rows[0].r.events.map((e) => e.label);

      // 1. Two open quotes on a lead: the rollback refuses, and changes nothing.
      await assert.rejects(() => admin.query(down), /rollback_blocked/);
      assert.ok(await exists("select to_regclass('public.quotes_one_open_inspection_offer_per_lead_idx') as f"), 'still applied after a blocked rollback');
      assert.ok(await exists("select to_regprocedure('public.vendor_revise_quote_pre97(uuid, integer, jsonb, text, text)') as f"));

      // 2. One of them withdrawn: the rollback runs.
      // Every lead in the database with two open quotes (the earlier tests left some) has its inspection offer withdrawn.
      await admin.query(`update public.quotes set status = 'withdrawn'
         where kind = 'inspection_offer' and status not in ('withdrawn', 'declined', 'expired')
           and lead_id in (select lead_id from public.quotes where status not in ('withdrawn', 'declined', 'expired') group by lead_id having count(*) > 1)`);
      assert.equal((await admin.query('select status from public.quotes where id = $1', [offer.quote_id])).rows[0].status, 'withdrawn');
      await admin.query(down);
      assert.equal(await exists("select to_regclass('public.quotes_one_open_inspection_offer_per_lead_idx') as f"), null);
      assert.equal(await exists("select to_regclass('public.quotes_one_open_job_price_per_lead_idx') as f"), null);
      assert.ok(await exists("select to_regclass('public.quotes_one_open_per_lead_idx') as f"), 'one open quote per lead is back');
      assert.equal(await exists("select to_regprocedure('public.vendor_lead_mark_quoted(uuid)') as f"), null);
      assert.equal(await exists("select to_regprocedure('public.vendor_revise_quote_pre97(uuid, integer, jsonb, text, text)') as f"), null);
      assert.equal(await exists("select to_regprocedure('public.buyer_list_request_timeline_pre97(uuid)') as f"), null);
      assert.equal((await admin.query("select count(*)::int as n from pg_trigger where tgname in ('quotes_mark_lead_quoted','quotes_clean_lines','booking_job_quotes_mark_lead_quoted')")).rows[0].n, 0);
      // The data stays: the revised quote with its lines, the withdrawn offer.
      const kept = (await admin.query('select revision, amount_minor, breakdown from public.quotes where id = $1', [price.quote_id])).rows[0];
      assert.equal(kept.revision, 2);
      assert.equal(kept.amount_minor, 170000);
      assert.equal(kept.breakdown.lines.length, 2);
      // Earlier behaviour: the timeline still reads, an inspection offer next to the open job price is refused.
      assert.ok((await timeline()).includes('Quote received'));
      await assert.rejects(() => send(ctx.as, vendor, leadId, 'inspection_offer', FEE, { visitAt: '2030-01-01T09:00:00Z' }), /quote_already_open/);

      // 3. It applies again and the data and behaviour are back.
      await admin.query(up);
      assert.ok(await exists("select to_regclass('public.quotes_one_open_inspection_offer_per_lead_idx') as f"));
      assert.equal(await exists("select to_regclass('public.quotes_one_open_per_lead_idx') as f"), null);
      const again = (await admin.query('select revision, amount_minor, breakdown from public.quotes where id = $1', [price.quote_id])).rows[0];
      assert.deepEqual(again, kept);
      const second = await send(ctx.as, vendor, leadId, 'inspection_offer', FEE, { visitAt: '2030-01-01T09:00:00Z' });
      assert.ok(second.quote_id, 'one job price and one inspection offer are allowed again');
      await call(ctx.as, vendor, "select public.vendor_revise_quote($1, $2, $3::jsonb, '', 'app')", [price.quote_id, 171000, JSON.stringify({ lines: [{ name: 'All', amount_minor: 171000 }] })]);
      assert.ok((await timeline()).includes('Quote updated'));
      await admin.query("update public.vendor_leads set status = 'sent' where id = $1", [leadId]);
      await call(ctx.as, vendor, "select public.vendor_revise_quote($1, $2, $3::jsonb, '', 'app')", [price.quote_id, 172000, JSON.stringify({ lines: [{ name: 'All', amount_minor: 172000 }] })]);
      assert.equal(await leadStatus(admin, leadId), 'quoted', 'the lead rule works again after re-applying');
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      // Queued buyer notices from these requests would crowd the delivery claim of later scenarios.
      await admin.query("delete from public.buyer_update_deliveries where request_id in (select id from public.requests where category_slug like 'p13x-%')");
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
    },
  },
];
