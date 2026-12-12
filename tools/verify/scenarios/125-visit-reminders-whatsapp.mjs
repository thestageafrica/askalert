/**
 * Scenario 125: the later visit reminders reach the WhatsApp queue once, and the new templates are registered.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, choose, makeWorld, pay } from '../p13x-fixtures.mjs';

export const title = 'Later visit reminders on WhatsApp: events written once, templates registered as drafts';

async function visitBooking(ctx, minutesAfterVisit, { arrived = false } = {}) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const { bookingId } = await choose(ctx, w, q);
  await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  await ctx.admin.query(
    `update public.bookings
        set current_stage = 'visit',
            visit_scheduled_at = timezone('utc', now()) - make_interval(mins => $2::int),
            arrived_at = case when $3 then timezone('utc', now()) else null end
      where id = $1`,
    [bookingId, minutesAfterVisit, arrived]);
  return bookingId;
}
const keys = async (ctx, bookingId) =>
  (await ctx.admin.query(
    `select event_key from public.booking_events where booking_id = $1 and event_key like 'visit_reminder_%' order by event_key`,
    [bookingId])).rows.map((r) => r.event_key);
const runTimer = (ctx) => ctx.admin.query('select public.process_visit_reminders_wa() as n');

export const tests = [
  {
    name: '35 minutes after the visit time with nobody checked in: the start note and the late note are written, once',
    async run(ctx) {
      const id = await visitBooking(ctx, 35);
      await runTimer(ctx);
      assert.deepEqual(await keys(ctx, id), ['visit_reminder_late', 'visit_reminder_start']);
      await runTimer(ctx);
      assert.deepEqual(await keys(ctx, id), ['visit_reminder_late', 'visit_reminder_start'], 'a second run adds nothing');
    },
  },
  {
    name: 'the vendor has checked in: no late note, no start note',
    async run(ctx) {
      const id = await visitBooking(ctx, 35, { arrived: true });
      await runTimer(ctx);
      assert.deepEqual(await keys(ctx, id), []);
    },
  },
  {
    name: '50 minutes before the visit: the 1 hour note is written for both sides to be told',
    async run(ctx) {
      const id = await visitBooking(ctx, -50);
      await runTimer(ctx);
      assert.deepEqual(await keys(ctx, id), ['visit_reminder_1h']);
    },
  },
  {
    name: 'a visit under review gets no reminders',
    async run(ctx) {
      const id = await visitBooking(ctx, 35);
      await ctx.admin.query(`insert into public.visit_cases (booking_id, reason) values ($1, 'nobody_checked_in')`, [id]);
      await runTimer(ctx);
      assert.deepEqual(await keys(ctx, id), []);
    },
  },
  {
    name: 'the three new templates are drafts in the registry, each with every variable in its body and a sample',
    async run(ctx) {
      const rows = (await ctx.admin.query(
        `select name, category, body, variable_names, example_values, status, buttons
           from public.whatsapp_templates
          where name in ('askalert_visit_late_buyer','askalert_visit_late_vendor','askalert_bank_changed') order by name`)).rows;
      assert.equal(rows.length, 3);
      for (const r of rows) {
        assert.equal(r.category, 'UTILITY');
        assert.equal(r.status, 'draft');
        const used = [...r.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
        assert.deepEqual([...new Set(used)].sort(), [...r.variable_names].sort(), `${r.name} variables match the body`);
        for (const v of r.variable_names) assert.ok(r.example_values[v], `${r.name} has a sample for ${v}`);
        assert.doesNotMatch(r.body, /escrow|\bhold\b|\bheld\b|protected funds|release funds|safekeeping|paystack/i);
        assert.ok(r.body.length <= 1024);
      }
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
