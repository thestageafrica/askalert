/**
 * Scenario 121: what both sides see and may do once a booking is closed.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, newBuyer, pay } from '../p13x-fixtures.mjs';
import { createAdmin } from '../helpers.mjs';

export const title = 'Closed booking: status lines, receipts, chat rules, appeal';

const hoursFromNow = (h) => new Date(Date.now() + h * 3600000).toISOString();
const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;

async function paidVisit(ctx, daysAhead = 3) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const { bookingId } = await choose(ctx, w, q);
  await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  await call(ctx.as, q.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [bookingId, hoursFromNow(daysAhead * 24), '']);
  return { w, vendor: q.vendor, buyer: w.buyer, bookingId };
}
const version = async (ctx, id) => (await ctx.admin.query('select state_version from public.bookings where id = $1', [id])).rows[0].state_version;
const cancel = async (ctx, who, x) =>
  one(ctx, who, 'select public.booking_cancel_visit($1, $2, $3) as r', [x.bookingId, await version(ctx, x.bookingId), 'Cannot make it']);
const summary = (ctx, who, x) => one(ctx, who, 'select public.booking_closure_summary($1) as r', [x.bookingId]);
const send = (ctx, who, conv, text = 'Hello there') => call(ctx.as, who, 'select public.conversation_send($1, $2) as r', [conv, text]);
const openChat = async (ctx, x) => (await one(ctx, x.buyer, 'select public.booking_open_chat($1) as r', [x.bookingId])).conversation_id;

export const tests = [
  {
    name: 'status lines: the buyer sees what was paid and refunded and the receipts; the vendor sees only their own figure; nothing leaks commission',
    async run(ctx) {
      const x = await paidVisit(ctx);
      assert.equal((await summary(ctx, x.buyer, x)).closed, false, 'not closed yet');
      await cancel(ctx, x.buyer, x);
      assert.equal((await summary(ctx, x.buyer, x)).money.state, 'under_review', 'the refund waits for an admin');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const waiting = (await ctx.admin.query("select id from public.refund_requests where booking_id = $1 and status = 'pending'", [x.bookingId])).rows[0];
      await call(ctx.as, ops, "select public.admin_decide_refund_request($1, 'approve', 'Checked')", [waiting.id]);
      const b = await summary(ctx, x.buyer, x);
      assert.equal(b.closed, true);
      assert.equal(b.cancelled_by, 'buyer');
      assert.equal(b.reason, 'The buyer cancelled in good time.');
      assert.equal(b.money.state, 'refunded_full');
      assert.equal(b.money.paid_minor, FEE);
      assert.equal(b.money.refunded_minor, FEE);
      assert.equal(b.receipts.length, 1);
      assert.ok(b.receipts[0].payment_id);
      assert.equal(b.receipts[0].credit_notes.length, 1, 'the credit note is there');
      assert.equal(b.appeal.available, true, 'no decision yet, so one request for a review is open');
      assert.equal(b.appeal.kind, 'review');
      const text = JSON.stringify(b);
      assert.doesNotMatch(text, /commission|payout|vendor_amount|net_minor/i, 'the buyer line never shows commission or payout');

      const v = await summary(ctx, x.vendor, x);
      assert.equal(v.cancelled_by, 'buyer');
      assert.ok(['nothing_owed', 'waiting', 'frozen', 'paid'].includes(v.money.state));
      assert.equal(v.receipts, undefined, 'the vendor gets no buyer receipts');
      assert.doesNotMatch(JSON.stringify(v), /paid_minor|refunded_minor|commission|credit_note/i, 'the vendor line shows only their own net');

      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(call(ctx.as, stranger, 'select public.booking_closure_summary($1)', [x.bookingId]), /not_authorised/);
    },
  },
  {
    name: 'no payment taken: the buyer line says so',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const x = { buyer: w.buyer, vendor: q.vendor, bookingId };
      await call(ctx.as, q.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [bookingId, hoursFromNow(72), '']).catch(() => {});
      await ctx.admin.query("update public.bookings set current_stage = 'cancelled' where id = $1", [bookingId]);
      const b = await summary(ctx, x.buyer, x);
      assert.equal(b.closed, true);
      assert.equal(b.money.state, 'no_payment');
    },
  },
  {
    name: 'the buyer cancelled: the vendor cannot write freely, gets one ready-made message, once; the buyer writes freely',
    async run(ctx) {
      const x = await paidVisit(ctx);
      const conv = await openChat(ctx, x);
      await send(ctx, x.vendor, conv, 'Before it closes');
      await cancel(ctx, x.buyer, x);
      await assert.rejects(send(ctx, x.vendor, conv), /chat_restricted/);
      await send(ctx, x.buyer, conv, 'Sorry, plans changed');
      const s = await summary(ctx, x.vendor, x);
      assert.equal(s.chat.rule, 'templated');
      assert.equal(s.chat.can_propose, true);
      await assert.rejects(call(ctx.as, x.buyer, 'select public.booking_propose_new_time($1)', [x.bookingId]), /not_authorised/);
      const r = await one(ctx, x.vendor, 'select public.booking_propose_new_time($1) as r', [x.bookingId]);
      assert.equal(r.conversation_id, conv, 'it goes to the same channel');
      const n = (await ctx.admin.query("select count(*)::int as n from public.messages where conversation_id = $1 and body like 'I am free to do this visit%'", [conv])).rows[0].n;
      assert.equal(n, 1);
      await assert.rejects(call(ctx.as, x.vendor, 'select public.booking_propose_new_time($1)', [x.bookingId]), /already_sent/);
      assert.equal((await summary(ctx, x.vendor, x)).chat.can_propose, false);
      await assert.rejects(call(ctx.as, x.vendor, 'select public.booking_set_chat_free($1, true)', [x.bookingId]), /not_authorised/);
      await assert.rejects(call(ctx.as, x.buyer, 'select public.booking_set_chat_free($1, true)', [x.bookingId]), /not_allowed/, 'the buyer cancelled, so there is nothing to opt into');
    },
  },
  {
    name: 'the vendor cancelled: free chat only after the buyer opts in; an early vendor cancel adds no strike',
    async run(ctx) {
      const x = await paidVisit(ctx, 3);
      const conv = await openChat(ctx, x);
      await cancel(ctx, x.vendor, x);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.vendor_strikes where booking_id = $1', [x.bookingId])).rows[0].n, 0);
      const bs = await summary(ctx, x.buyer, x);
      assert.equal(bs.cancelled_by, 'vendor');
      assert.equal(bs.chat.can_opt_in, true);
      await assert.rejects(send(ctx, x.vendor, conv), /chat_restricted/);
      assert.equal((await summary(ctx, x.vendor, x)).chat.can_propose, false, 'the ready-made message is only for a buyer cancel');
      await one(ctx, x.buyer, 'select public.booking_set_chat_free($1, true) as r', [x.bookingId]);
      await send(ctx, x.vendor, conv, 'I am sorry about that');
      await one(ctx, x.buyer, 'select public.booking_set_chat_free($1, false) as r', [x.bookingId]);
      await assert.rejects(send(ctx, x.vendor, conv), /chat_restricted/);
    },
  },
  {
    name: 'seven days after closing the chat is read-only for everyone',
    async run(ctx) {
      const x = await paidVisit(ctx);
      const conv = await openChat(ctx, x);
      await cancel(ctx, x.buyer, x);
      await ctx.admin.query("update public.booking_events set created_at = created_at - interval '8 days' where booking_id = $1 and event_key = 'booking_cancelled'", [x.bookingId]);
      await assert.rejects(send(ctx, x.buyer, conv), /chat_closed/);
      await assert.rejects(send(ctx, x.vendor, conv), /chat_closed/);
      assert.equal((await summary(ctx, x.buyer, x)).chat.rule, 'read_only');
    },
  },
  {
    name: 'an open dispute locks the chat for both sides and keeps it as evidence',
    async run(ctx) {
      const x = await paidVisit(ctx);
      const conv = await openChat(ctx, x);
      await send(ctx, x.buyer, conv, 'Before the issue');
      await one(ctx, x.buyer, 'select public.booking_dispute($1, $2, $3) as r', [x.bookingId, await version(ctx, x.bookingId), 'The vendor did not turn up at all']);
      await assert.rejects(send(ctx, x.buyer, conv), /chat_locked/);
      await assert.rejects(send(ctx, x.vendor, conv), /chat_locked/);
      const msgs = (await ctx.admin.query("select count(*)::int as n from public.messages where conversation_id = $1 and body = 'Before the issue'", [conv])).rows[0].n;
      assert.equal(msgs, 1, 'what was said before stays');
    },
  },
  {
    name: 'one appeal for each side, for seven days after an admin decision; admins list it and close it with a note',
    async run(ctx) {
      const x = await paidVisit(ctx);
      await ctx.admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [x.bookingId, hoursFromNow(-25)]);
      await ctx.admin.query('select public.process_booking_timers()');
      const c = (await ctx.admin.query("select id from public.visit_cases where booking_id = $1 and status = 'open'", [x.bookingId])).rows[0];
      assert.ok(c, 'a case is open');
      let s = await summary(ctx, x.buyer, x);
      assert.equal(s.closed, false);

      const ops = await createAdmin(ctx.admin, 'admin_operations');
      await one(ctx, ops, 'select public.admin_resolve_visit_case($1,$2,$3,$4,$5) as r', [c.id, 'refund_full', null, 'Phoned both, vendor did not go', false]);
      s = await summary(ctx, x.vendor, x);
      assert.equal(s.closed, true);
      assert.equal(s.reason, 'AskAlert reviewed the visit and approved a refund of the inspection fee.');
      assert.equal(s.appeal.available, true);
      assert.equal(s.appeal.kind, 'appeal', 'a decision exists, so it is an appeal');

      await assert.rejects(call(ctx.as, x.vendor, 'select public.booking_request_appeal($1, $2)', [x.bookingId, 'short']), /note_required/);
      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(call(ctx.as, stranger, 'select public.booking_request_appeal($1, $2)', [x.bookingId, 'I think this was wrong']), /not_authorised/);
      const a = await one(ctx, x.vendor, 'select public.booking_request_appeal($1, $2) as r', [x.bookingId, 'I was at the address and have the photos']);
      assert.ok(a.appeal_id);
      await assert.rejects(call(ctx.as, x.vendor, 'select public.booking_request_appeal($1, $2)', [x.bookingId, 'I want to appeal this again']), /already_appealed/);
      // Since migration 440 the other side has an appeal of its own.
      const theirs = await one(ctx, x.buyer, 'select public.booking_request_appeal($1, $2) as r', [x.bookingId, 'I also want to appeal this']);
      assert.notEqual(theirs.appeal_id, a.appeal_id);
      assert.equal((await summary(ctx, x.vendor, x)).appeal.sent, true);
      assert.ok((await ctx.admin.query("select 1 from public.admin_notifications where dedupe_key = $1", ['appeal_open:' + a.appeal_id])).rows.length);

      await assert.rejects(call(ctx.as, x.buyer, "select public.admin_list_booking_appeals('open')"), /permission_denied/);
      const list = await one(ctx, ops, "select public.admin_list_booking_appeals('open') as r");
      assert.ok(list.find((r) => r.id === a.appeal_id));
      const sup = await createAdmin(ctx.admin, 'admin_support');
      await assert.rejects(call(ctx.as, sup, 'select public.admin_close_booking_appeal($1,$2,$3)', [a.appeal_id, 'unchanged', 'Checked the photos, decision stands']), /permission_denied/);
      await assert.rejects(call(ctx.as, ops, 'select public.admin_close_booking_appeal($1,$2,$3)', [a.appeal_id, 'unchanged', 'no']), /reason_required/);
      // Someone else reads the appeal, not the person who decided (migration 440).
      await assert.rejects(call(ctx.as, ops, 'select public.admin_close_booking_appeal($1,$2,$3)', [a.appeal_id, 'unchanged', 'Checked the photos, decision stands']), /different_reviewer/);
      const second = await createAdmin(ctx.admin, 'admin_operations');
      await one(ctx, second, 'select public.admin_close_booking_appeal($1,$2,$3) as r', [a.appeal_id, 'unchanged', 'Checked the photos, decision stands']);
      const row = (await ctx.admin.query('select status, outcome from public.booking_appeals where id = $1', [a.appeal_id])).rows[0];
      assert.equal(row.status, 'closed');
      assert.equal(row.outcome, 'unchanged');
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'booking_appeal_closed' and record_id = $1", [a.appeal_id])).rows[0].n, 1);
    },
  },
  {
    name: 'the appeal window ends seven days after the decision',
    async run(ctx) {
      const x = await paidVisit(ctx);
      await ctx.admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [x.bookingId, hoursFromNow(-25)]);
      await ctx.admin.query('select public.process_booking_timers()');
      const c = (await ctx.admin.query("select id from public.visit_cases where booking_id = $1 and status = 'open'", [x.bookingId])).rows[0];
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      await one(ctx, ops, 'select public.admin_resolve_visit_case($1,$2,$3,$4,$5) as r', [c.id, 'refund_full', null, 'Phoned both, vendor did not go', false]);
      await ctx.admin.query("update public.visit_cases set decided_at = decided_at - interval '8 days' where id = $1", [c.id]);
      assert.equal((await summary(ctx, x.buyer, x)).appeal.available, false);
      await assert.rejects(call(ctx.as, x.buyer, 'select public.booking_request_appeal($1, $2)', [x.bookingId, 'I would like this looked at']), /appeal_closed/);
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
