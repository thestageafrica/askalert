/**
 * Scenario 134: the Dispute/Support page. A dispute from the page freezes the payout, both sides and
 * AskAlert can reply, contact details are hidden between the two sides, photos are private, a case
 * with no booking is never shown to the other side, and earnings name the job.
 */
import assert from 'node:assert/strict';
import { signedIn } from '../helpers.mjs';
import { addQuote, call, choose, makeWorld, newBuyer, pay } from '../p13x-fixtures.mjs';

export const title = 'Dispute/Support: both sides raise and answer cases, private photos, earnings by job';

const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
const rpc = async (ctx, who, sql, params = []) => (await call(ctx.as, who, sql, params)).rows[0].r;
const submit = (ctx, who, mode, type, requestId, subject = 'Work not right', message = 'The unit is still leaking water.') =>
  rpc(ctx, who, 'select public.submit_support_case($1, $2, $3, $4, $5, $6) as r', [mode, type, requestId, 'general', subject, message]);
const mine = (ctx, who, mode) => rpc(ctx, who, 'select public.list_my_support_cases($1) as r', [mode]);
const reply = (ctx, who, kind, id, body) => rpc(ctx, who, 'select public.support_case_reply($1, $2, $3) as r', [kind, id, body]);

async function bookedWorld(ctx) {
  const w = await makeWorld(ctx, { policy: 'none' });
  const quote = await addQuote(ctx, w, { type: 'fixed', amount: 1800000 });
  const { bookingId } = await choose(ctx, w, quote);
  await pay(ctx, w.buyer, bookingId, 'service_payment');
  return { w, bookingId, vendor: quote.vendor, requestId: w.created.request_id };
}

export const tests = [
  {
    name: 'the dropdowns list only your own requests and jobs',
    async run(ctx) {
      const x = await bookedWorld(ctx);
      const buyerOptions = await rpc(ctx, x.w.buyer, "select public.support_options('buyer') as r");
      assert.deepEqual(buyerOptions.map((o) => o.request_id), [x.requestId]);
      assert.equal(buyerOptions[0].booked, true);
      const vendorOptions = await rpc(ctx, x.vendor, "select public.support_options('vendor') as r");
      assert.deepEqual(vendorOptions.map((o) => o.request_id), [x.requestId]);
      assert.match(vendorOptions[0].ref, /^LD-/);
      const stranger = await newBuyer(ctx.admin);
      assert.deepEqual(await rpc(ctx, stranger, "select public.support_options('buyer') as r"), []);
      await assert.rejects(submit(ctx, stranger, 'buyer', 'dispute', x.requestId), /request_not_yours/);
      await assert.rejects(submit(ctx, stranger, 'vendor', 'dispute', x.requestId), /request_not_yours/);
    },
  },
  {
    name: 'a vendor dispute from the page freezes the payout; both sides and AskAlert reply; numbers are hidden between them',
    async run(ctx) {
      const x = await bookedWorld(ctx);
      const made = await submit(ctx, x.vendor, 'vendor', 'dispute', x.requestId);
      assert.equal(made.payout_frozen, true);
      assert.equal((await one(ctx, 'select current_stage from public.bookings where id = $1', [x.bookingId])).current_stage, 'disputed');
      await assert.rejects(submit(ctx, x.w.buyer, 'buyer', 'dispute', x.requestId), /already_open/);

      await reply(ctx, x.w.buyer, 'claim', made.id, 'Call me on 08031234567 please');
      await reply(ctx, x.w.ops, 'claim', made.id, 'We are looking into it.');
      const seen = await mine(ctx, x.vendor, 'vendor');
      assert.equal(seen.length, 1);
      assert.equal(seen[0].opened_by, 'vendor');
      assert.equal(seen[0].subject, 'Work not right');
      assert.equal(seen[0].status, 'under_review');
      assert.equal(seen[0].payout_frozen, true, 'the page can say the money is paused');
      assert.equal(seen[0].booking_id, x.bookingId);
      assert.doesNotMatch(seen[0].messages[0].body, /08031234567/);
      assert.equal(seen[0].messages[1].role, 'admin');
      assert.equal((await mine(ctx, x.w.buyer, 'buyer'))[0].id, made.id);
      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(reply(ctx, stranger, 'claim', made.id, 'Let me in'), /not_authorised/);
      // The booking desk decides a live booking dispute, not the plain claims desk.
      await assert.rejects(rpc(ctx, x.w.ops, "select public.admin_resolve_claim($1, 'no_action', 'x') as r", [made.id]), /use_booking_issues/);
    },
  },
  {
    name: 'photos are seen by their sender and AskAlert, never by the other side, and only once scanned',
    async run(ctx) {
      const x = await bookedWorld(ctx);
      const made = await submit(ctx, x.w.buyer, 'buyer', 'dispute', x.requestId);
      const started = await rpc(ctx, x.w.buyer, "select public.support_start_photo('claim', $1, 'image/jpeg') as r", [made.id]);
      await assert.rejects(
        call(ctx.as, x.vendor, "insert into storage.objects (bucket_id, name) values ('case-evidence', $1)", [started.path]),
        /row-level security/,
      );
      await call(ctx.as, x.w.buyer, "insert into storage.objects (bucket_id, name) values ('case-evidence', $1)", [started.path]);
      await rpc(ctx, x.w.buyer, 'select public.support_submit_photo($1) as r', [started.photo_id]);
      const files = async (who) =>
        (await ctx.as(signedIn(typeof who === 'string' ? who : who.userId), (c) =>
          c.query("select name from storage.objects where bucket_id = 'case-evidence' and name = $1", [started.path]))).rows.length;
      // Scanning or not scanned yet: either way the vendor never sees it.
      await ctx.admin.query("update public.case_attachments set status = 'scanning' where id = $1", [started.photo_id]);
      assert.equal(await files(x.w.buyer), 0);
      await ctx.admin.query("select public.record_case_photo_scan($1, 'clean')", [started.photo_id]);
      assert.equal(await files(x.w.buyer), 1);
      assert.equal(await files(x.w.ops), 1);
      assert.equal(await files(x.vendor), 0);
      assert.equal((await mine(ctx, x.vendor, 'vendor'))[0].photos.length, 0);
    },
  },
  {
    name: 'a dispute on a finished booking freezes unpaid money and unfreezes when AskAlert closes it',
    async run(ctx) {
      const x = await bookedWorld(ctx);
      await ctx.admin.query("update public.bookings set current_stage = 'done' where id = $1", [x.bookingId]);
      const made = await submit(ctx, x.w.buyer, 'buyer', 'dispute', x.requestId);
      const frozen = async () =>
        (await one(ctx, "select count(*)::int as n from public.payouts where booking_id = $1 and frozen", [x.bookingId])).n;
      const unpaid = (await one(ctx, "select count(*)::int as n from public.payouts where booking_id = $1 and status = 'pending'", [x.bookingId])).n;
      assert.ok(unpaid > 0);
      assert.equal(await frozen(), unpaid);
      const earnings = await rpc(ctx, x.vendor, 'select public.vendor_list_earnings() as r');
      assert.equal(earnings[0].request_id, x.requestId);
      assert.match(earnings[0].job_ref, /^LD-/);
      assert.equal(earnings[0].frozen, true);
      assert.equal((await mine(ctx, x.w.buyer, 'buyer'))[0].payout_frozen, true);
      assert.deepEqual(await rpc(ctx, x.w.buyer, 'select public.vendor_list_earnings() as r'), []);
      await rpc(ctx, x.w.ops, "select public.admin_resolve_claim($1, 'no_action', 'Checked') as r", [made.id]);
      assert.equal(await frozen(), 0);
      assert.equal((await mine(ctx, x.w.buyer, 'buyer'))[0].payout_frozen, false);
    },
  },
  {
    name: 'a case with no booking stays between its opener and AskAlert; general support reaches the admin desk',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'none' });
      const quote = await addQuote(ctx, w, { type: 'fixed', amount: 1800000 });
      const made = await submit(ctx, quote.vendor, 'vendor', 'dispute', w.created.request_id);
      assert.equal(made.payout_frozen, false);
      assert.deepEqual(await mine(ctx, w.buyer, 'buyer'), []);
      await assert.rejects(reply(ctx, w.buyer, 'claim', made.id, 'What is this?'), /not_authorised/);

      const ticket = await submit(ctx, w.buyer, 'buyer', 'support', null, 'Question', 'How do plans work here?');
      assert.equal(ticket.kind, 'ticket');
      const inbox = await rpc(ctx, w.ops, "select public.admin_list_support_cases('open') as r");
      assert.ok(inbox.some((c) => c.id === ticket.id) && inbox.some((c) => c.id === made.id));
      await reply(ctx, w.ops, 'ticket', ticket.id, 'Plans renew each month.');
      const seen = await mine(ctx, w.buyer, 'buyer');
      assert.equal(seen[0].messages[0].role, 'admin');
      assert.equal(seen[0].status, 'in_progress');
      await rpc(ctx, w.ops, "select public.admin_set_ticket_status($1, 'closed') as r", [ticket.id]);
      await assert.rejects(reply(ctx, w.buyer, 'ticket', ticket.id, 'One more thing'), /case_closed/);
      await assert.rejects(rpc(ctx, w.buyer, "select public.admin_list_support_cases('open') as r"), /permission_denied/);
      const note = await one(ctx, "select url from public.notifications where user_id = $1 order by created_at desc limit 1", [w.buyer]);
      assert.equal(note.url, `/app/disputes/?case=${ticket.id}`);
    },
  },
  {
    name: 'each message carries its author photo: approved buyer and vendor photos and the staff photo',
    async run(ctx) {
      const x = await bookedWorld(ctx);
      const made = await submit(ctx, x.w.buyer, 'buyer', 'dispute', x.requestId);
      const uid = async (who) => (await rpc(ctx, who, 'select auth.uid() as r'));
      const buyerId = await uid(x.w.buyer);
      const opsId = await uid(x.w.ops);
      await ctx.admin.query(
        `insert into public.profile_avatars (user_id, mode, storage_path, status, approved_url)
         values ($1, 'buyer', 'buyer/x.webp', 'approved', 'https://cdn.example/avatars/buyer/x.webp')`, [buyerId]);
      await rpc(ctx, x.w.ops, 'select public.set_my_staff_avatar($1) as r', ['https://cdn.example/avatars/admin/' + opsId + '/a.webp']);
      await assert.rejects(rpc(ctx, x.w.ops, 'select public.set_my_staff_avatar($1) as r', ['https://cdn.example/avatars/admin/someone-else/a.webp']), /invalid_avatar_url/);
      await assert.rejects(rpc(ctx, x.w.buyer, 'select public.set_my_staff_avatar($1) as r', ['https://cdn.example/avatars/admin/' + buyerId + '/a.webp']), /permission_denied/);
      await reply(ctx, x.w.buyer, 'claim', made.id, 'Here is more detail on the problem');
      await reply(ctx, x.w.ops, 'claim', made.id, 'We are on it.');
      const seen = (await mine(ctx, x.w.buyer, 'buyer'))[0];
      const byRole = Object.fromEntries(seen.messages.map((m) => [m.role, m.avatar_url]));
      assert.equal(byRole.buyer, 'https://cdn.example/avatars/buyer/x.webp');
      assert.equal(byRole.admin, 'https://cdn.example/avatars/admin/' + opsId + '/a.webp');
    },
  },
  {
    name: 'the buyer request says under review while a dispute on its booking is open',
    async run(ctx) {
      const x = await bookedWorld(ctx);
      const list = async () => (await rpc(ctx, x.w.buyer, 'select public.buyer_list_requests() as r')).find((r) => r.id === x.requestId);
      assert.equal((await list()).under_review, false);
      const made = await submit(ctx, x.w.buyer, 'buyer', 'dispute', x.requestId);
      assert.equal((await list()).under_review, true);
      const detail = await rpc(ctx, x.w.buyer, 'select public.buyer_get_request($1) as r', [x.requestId]);
      assert.equal(detail.under_review, true);
      await ctx.admin.query(`update public.claims set status = 'closed' where id = $1`, [made.id]);
      assert.equal((await list()).under_review, false);
    },
  },
  {
    name: 'a dispute tells both sides the payout is paused, with a link to the booking and no banned words',
    async run(ctx) {
      const x = await bookedWorld(ctx);
      await submit(ctx, x.w.buyer, 'buyer', 'dispute', x.requestId);
      const ids = async (who) => await rpc(ctx, who, 'select auth.uid()::text as r');
      const note = async (who, type) => (await ctx.admin.query('select title, body, url from public.notifications where user_id = $1 and event_type = $2', [await ids(who), type])).rows;
      const v = await note(x.vendor, 'payout.held');
      const b = await note(x.w.buyer, 'payout.held.buyer');
      assert.equal(v.length, 1);
      assert.equal(b.length, 1);
      assert.match(v[0].url, /^\/vendor\/bookings\/detail\/\?id=/);
      assert.match(b[0].url, /^\/app\/request\/open\/\?id=/);
      for (const n of [...v, ...b]) assert.doesNotMatch(n.title + ' ' + n.body, /\b(hold|held|escrow)\b/i);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      // Scenarios sort as text, so 134 runs before 53, which assumes no published catalog.
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
