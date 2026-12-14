/**
 * Scenario 132: Start job writes the timeline once and is offered once, the plan says when the job
 * started, and the vendor's lead shows what the buyer wrote without the private venue text.
 */
import assert from 'node:assert/strict';
import { addQuote, call, eventKeys, fixedBookingInService, makeWorld, plan } from '../p13x-fixtures.mjs';

export const title = 'Start job and the buyer brief on a lead';

/** Later scenarios expect no published test catalog. */
const dropCatalog = (ctx) => ctx.admin.query("delete from public.catalog_versions where change_note = 'p13x'");

const secondaryKeys = (p) => (p.next_action.secondary ?? []).map((s) => s.key);

export const tests = [
  {
    name: 'start job: one timeline line, one buyer event, the button goes away and the time is on the plan',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'none' });
      const x = await fixedBookingInService(ctx, w);

      const before = await plan(ctx.as, x.vendor, x.bookingId);
      assert.ok(secondaryKeys(before).includes('start_job'));
      assert.equal(before.job_started_at, null);

      const startedEvents = async () =>
        (
          await ctx.admin.query(
            `select count(*)::int as n from public.request_events
              where request_id = $1 and kind = 'job_started' and channel = 'app'`,
            [w.created.request_id],
          )
        ).rows[0].n;

      const start = () => call(ctx.as, x.vendor, 'select public.vendor_start_booking($1) as r', [x.bookingId]);
      await start();
      const again = (await start()).rows[0].r;
      assert.equal(again.already_started, true);
      assert.equal(await startedEvents(), 1, 'the buyer is told once');
      assert.equal((await eventKeys(ctx.admin, x.bookingId)).filter((k) => k === 'job_started').length, 1);

      const after = await plan(ctx.as, x.vendor, x.bookingId);
      assert.ok(after.job_started_at);
      assert.equal(after.job_finished_at, null);
      assert.ok(!secondaryKeys(after).includes('start_job'));
      assert.ok(secondaryKeys(after).includes('mark_job_done'));
      assert.equal((await plan(ctx.as, w.buyer, x.bookingId)).job_started_at, after.job_started_at);

      await assert.rejects(
        () => call(ctx.as, w.buyer, 'select public.vendor_start_booking($1)', [x.bookingId]),
        /not_authorised/,
        'only the vendor starts the job',
      );
      await dropCatalog(ctx);
    },
  },
  {
    name: 'the lead shows the buyer’s words and inspection time, with contacts masked and no venue',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await ctx.admin.query(
        `update public.requests
            set need_payload = need_payload || jsonb_build_object('structured',
                  coalesce(need_payload->'structured', '{}'::jsonb) || $2::jsonb)
          where id = $1`,
        [
          w.created.request_id,
          JSON.stringify({
            venueText: '12 Admiralty Way',
            startDate: '2026-12-20',
            attributes: {
              problem: 'AC leaks. Call me on 0803 123 4567',
              inspection_requested: true,
              inspection_date: '2026-12-18',
              inspection_time: '10:30',
            },
          }),
        ],
      );
      const q = await addQuote(ctx, w, { type: 'fixed', amount: 1800000 });
      const lead = (await call(ctx.as, q.vendor, 'select public.vendor_get_lead($1) as r', [q.leadId])).rows[0].r;

      assert.match(lead.buyer_brief.problem, /^AC leaks/);
      assert.doesNotMatch(lead.buyer_brief.problem, /0803|4567/);
      assert.equal(lead.buyer_brief.inspection_requested, true);
      assert.equal(lead.buyer_brief.inspection_date, '2026-12-18');
      assert.equal(lead.buyer_brief.inspection_time, '10:30');
      assert.equal(lead.buyer_brief.job_date, '2026-12-20');
      assert.doesNotMatch(JSON.stringify(lead), /Admiralty Way|venueText/, 'the address stays private');
      await dropCatalog(ctx);
    },
  },
];
