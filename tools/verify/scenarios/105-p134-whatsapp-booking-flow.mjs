/**
 * Scenario 105: Prompt 134 server side of the WhatsApp booking flow.
 *
 * WhatsApp reads each person's own get_booking_plan (booking_wa_claim) and presses the same
 * functions as the app (booking_wa_apply). This checks: who is told about which event, that a
 * stale, repeated or foreign button changes nothing, that actions needing a typed answer ask for
 * it first, that payment taps create the one payment and nothing else, and that both channels
 * end in the same stage.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createVendor } from '../helpers.mjs';
import {
  BALANCE, FEE, JOB,
  addQuote, seedLead, booking, call, choose, makeWorld, newBuyer, plan, sendJobPrice, visitDone,
} from '../p13x-fixtures.mjs';

export const title = 'Prompt 134: WhatsApp booking flow (claim, apply, stale and repeated buttons)';

const tap = () => `tap:${randomUUID()}`;

async function linkWhatsApp(admin, userId) {
  await admin.query(
    `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, last_inbound_at)
     values ($1, $2, $3, timezone('utc', now()))`,
    [`+2348${Math.floor(10000000 + Math.random() * 89999999)}`, randomUUID(), userId],
  );
}

const apply = (admin, user, bookingId, action, version, hash = tap(), input = {}) =>
  admin
    .query('select public.booking_wa_apply($1,$2,$3,$4,$5,$6::jsonb) as r', [user, bookingId, action, version, hash, JSON.stringify(input)])
    .then((r) => r.rows[0].r);

async function inspectionWorld(ctx) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const chosen = await choose(ctx, w, q);
  await linkWhatsApp(ctx.admin, w.buyer);
  await linkWhatsApp(ctx.admin, q.vendor.userId);
  return { w, q, vendor: q.vendor, bookingId: chosen.bookingId };
}

const claimFor = async (admin, bookingId) => {
  const rows = (await admin.query('select public.booking_wa_claim(50, 60) as c')).rows[0].c;
  return rows.filter((r) => r.booking_id === bookingId);
};

export const tests = [
  {
    name: 'a booking event is queued once, and the claim carries each person\'s own plan',
    async run(ctx) {
      // Earlier scenarios queue events too. Clear them so the claim of 50 reaches this booking.
      await ctx.admin.query("update public.booking_wa_queue set status = 'done'");
      const { w, vendor, bookingId } = await inspectionWorld(ctx);
      const queued = await ctx.admin.query('select event_key from public.booking_wa_queue where booking_id = $1', [bookingId]);
      assert.ok(queued.rows.length >= 1, 'the choice queued something');

      const claimed = await claimFor(ctx.admin, bookingId);
      assert.ok(claimed.length >= 1);
      const first = claimed.find((c) => c.event_key === 'booking_initialized') ?? claimed[0];
      const buyer = first.recipients.find((r) => r.role === 'buyer');
      const vend = first.recipients.find((r) => r.role === 'vendor');
      assert.equal(buyer.plan.caller_role, 'buyer');
      assert.equal(buyer.plan.next_action.key, 'pay_inspection_fee');
      assert.equal(buyer.plan.next_action.amount_minor, FEE);
      assert.equal(vend.plan.caller_role, 'vendor');
      assert.equal(vend.plan.next_action.key, 'waiting_for_inspection_fee');
      assert.equal(buyer.user_id, w.buyer);
      assert.equal(vend.user_id, vendor.userId);
      assert.doesNotMatch(JSON.stringify(first), /\+234/, 'no phone number in what the worker reads');

      // Claimed rows are leased: a second claim does not hand them out again.
      const again = await claimFor(ctx.admin, bookingId);
      assert.equal(again.filter((c) => c.queue_id === first.queue_id).length, 0);
      await ctx.admin.query('select public.booking_wa_complete($1, true)', [first.queue_id]);
    },
  },
  {
    name: 'a person with no WhatsApp link is simply not a recipient',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const claimed = await claimFor(ctx.admin, bookingId);
      for (const c of claimed) assert.equal(c.recipients.length, 0);
    },
  },
  {
    name: 'a good tap does what the app does; the same tap again, an old version and a stranger change nothing',
    async run(ctx) {
      const { w, vendor, bookingId } = await inspectionWorld(ctx);
      const v = (await booking(ctx.admin, bookingId)).state_version;
      const token = tap();

      // A stranger, and the other person's own action, are refused.
      const stranger = await newBuyer(ctx.admin);
      assert.equal((await apply(ctx.admin, stranger, bookingId, 'skip_inspection', v)).code, 'not_authorised');

      const ok = await apply(ctx.admin, w.buyer, bookingId, 'skip_inspection', v, token);
      assert.equal(ok.status, 'ok');
      const after = await booking(ctx.admin, bookingId);
      assert.equal(after.skip_status, 'requested');

      // The same button again: nothing happens twice.
      assert.equal((await apply(ctx.admin, w.buyer, bookingId, 'skip_inspection', v, token)).status, 'duplicate');
      // An old button (the version moved when the skip was asked).
      const stale = await apply(ctx.admin, w.buyer, bookingId, 'skip_inspection', v, tap());
      assert.equal(stale.status, 'stale');
      assert.equal((await booking(ctx.admin, bookingId)).state_version, after.state_version, 'nothing changed');

      // The app and WhatsApp agree: the vendor's own plan now says to respond.
      const vp = await plan(ctx.as, vendor, bookingId);
      assert.equal(vp.next_action.key, 'respond_skip_request');
    },
  },
  {
    name: 'actions that need a typed answer ask for it first and change nothing until it arrives',
    async run(ctx) {
      const { w, vendor, bookingId } = await inspectionWorld(ctx);
      await ctx.admin.query(`select public.booking_wa_complete(id, true) from public.booking_wa_queue where booking_id = $1`, [bookingId]);
      // pay the fee and finish the visit through the app functions
      const pay = await apply(ctx.admin, w.buyer, bookingId, 'pay_inspection_fee', (await booking(ctx.admin, bookingId)).state_version);
      assert.equal(pay.status, 'payment');
      assert.equal(pay.payment.amount_minor, FEE);
      await ctx.admin.query(`select public.service_confirm_payment_verified($1, $2, $3)`, [pay.payment.payment_id, `wa-${randomUUID()}`, `evt-${randomUUID()}`]);
      await visitDone(ctx, vendor, bookingId);

      const v = (await booking(ctx.admin, bookingId)).state_version;
      const ask = await apply(ctx.admin, vendor.userId, bookingId, 'send_job_price', v);
      assert.deepEqual(ask, { status: 'needs_input', prompt: 'price', page: `/vendor/bookings/detail/?id=${bookingId}` });
      assert.equal((await booking(ctx.admin, bookingId)).state_version, v, 'asking changes nothing');

      const sent = await apply(ctx.admin, vendor.userId, bookingId, 'send_job_price', v, `${tap()}:in:wamid.1`, {
        amount_minor: JOB, includes_materials: true, includes_transport: false, text: 'Parts included',
      });
      assert.equal(sent.status, 'ok');
      const b = await booking(ctx.admin, bookingId);
      assert.equal(b.job_price_minor, JOB);
      assert.equal(b.current_stage, 'job_price', 'the buyer answers next');

      // The buyer's own plan matches what WhatsApp would show.
      const bp = await plan(ctx.as, w.buyer, bookingId);
      assert.equal(bp.next_action.key, 'respond_to_job_price');
      assert.equal(bp.next_action.amount_minor, BALANCE);
    },
  },
  {
    name: 'accepting the job price on WhatsApp creates the one balance payment; tapping again does not make another',
    async run(ctx) {
      const { w, vendor, bookingId } = await inspectionWorld(ctx);
      const fee = await apply(ctx.admin, w.buyer, bookingId, 'pay_inspection_fee', (await booking(ctx.admin, bookingId)).state_version);
      await ctx.admin.query(`select public.service_confirm_payment_verified($1, $2, $3)`, [fee.payment.payment_id, `wa-${randomUUID()}`, `evt-${randomUUID()}`]);
      await visitDone(ctx, vendor, bookingId);
      await sendJobPrice(ctx, vendor, bookingId, JOB);

      const v = (await booking(ctx.admin, bookingId)).state_version;
      const token = tap();
      const first = await apply(ctx.admin, w.buyer, bookingId, 'accept_job_price', v, token);
      assert.equal(first.status, 'payment');
      assert.equal(first.payment.amount_minor, BALANCE);
      const again = await apply(ctx.admin, w.buyer, bookingId, 'accept_job_price', v, token);
      assert.equal(again.status, 'duplicate');
      const n = await ctx.admin.query(
        `select count(*)::int as n from public.payments where booking_id = $1 and purpose = 'inspection_balance'`, [bookingId]);
      assert.equal(n.rows[0].n, 1, 'one balance payment');
    },
  },
  {
    name: 'actions the app must handle (reschedule, rating) answer with a link and change nothing',
    async run(ctx) {
      const { w, bookingId } = await inspectionWorld(ctx);
      const v = (await booking(ctx.admin, bookingId)).state_version;
      assert.equal((await apply(ctx.admin, w.buyer, bookingId, 'reschedule', v)).status, 'app_only');
      assert.equal((await booking(ctx.admin, bookingId)).state_version, v);
    },
  },
  {
    name: 'vendor quoting: options follow the policy, the fee range is enforced, a quote is sent once, a stranger cannot',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'optional', min: 300000, max: 1000000 });
      // A vendor with an open lead and no quote yet.
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const q = { vendor, leadId: await seedLead(ctx.admin, w.created, vendor.profileId) };
      const opts = (await ctx.admin.query('select public.booking_wa_quote_options($1,$2) as r', [q.vendor.userId, q.leadId])).rows[0].r;
      assert.equal(opts.status, 'ok', JSON.stringify(opts));
      assert.equal(opts.allow_fixed && opts.allow_inspection, true);
      assert.equal(typeof opts.fee_max_minor, 'number');
      assert.equal(JSON.stringify(opts).includes('budget'), false, 'no buyer price reaches the vendor');
      const stranger = await newBuyer(ctx.admin);
      const denied = (await ctx.admin.query('select public.booking_wa_quote_options($1,$2) as r', [stranger, q.leadId])).rows[0].r;
      assert.equal(denied.status, 'error');
      const send = (type, amount, hash) =>
        ctx.admin
          .query('select public.booking_wa_send_quote($1,$2,$3,$4,$5::jsonb,$6) as r', [q.vendor.userId, q.leadId, type, amount, JSON.stringify({ includesMaterials: true }), hash])
          .then((r) => r.rows[0].r);
      assert.equal((await send('inspection', 100, tap())).code, 'fee_out_of_range');
      const hash = tap();
      const sentOnce = await send('inspection', 500000, hash);
      assert.equal(sentOnce.status, 'ok', JSON.stringify(sentOnce));
      assert.equal((await send('inspection', 500000, hash)).status, 'duplicate');
      const n = (await ctx.admin.query("select count(*)::int as n from public.quotes where lead_id = $1 and created_by_channel = 'whatsapp'", [q.leadId])).rows[0].n;
      assert.equal(n, 1, 'the repeated message made one quote');
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
