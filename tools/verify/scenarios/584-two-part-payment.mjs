/** Scenario 584: paying in two parts, chosen by the buyer before the invoice (migration 498). */
import assert from 'node:assert/strict';
import { FEE, acceptJobPrice, addQuote, inspectionBookingWithFeePaid, makeWorld, notificationsFor, pay, sendJobPrice, visitDone } from '../p13x-fixtures.mjs';
import { checkout, confirmPayment, finishWork, partRows, partsJob, partsOff, partsOn, releasePart, row, rpc, staff, startWork, withSetting } from '../p44-fixtures.mjs';

export const title = 'Two-part payment: the split, its fee, the invoice, the two payouts and who is told';

const PRICE = 10000000; // ₦100,000
const withVat = async (ctx, fn) => {
  const before = (await row(ctx, 'select id, vat_enabled from public.get_active_rate_settings()'));
  await ctx.admin.query('update public.rate_settings set vat_enabled = true where id = $1', [before.id]);
  try {
    return await fn();
  } finally {
    await ctx.admin.query('update public.rate_settings set vat_enabled = $2 where id = $1', [before.id, before.vat_enabled]);
  }
};
const check = (ctx, who, quoteId, pct) => rpc(ctx, who, 'select public.buyer_payment_check($1, null, $2) as r', [quoteId, pct]);
const payment = (ctx, id) => row(ctx, 'select * from public.payments where id = $1', [id]);
const lines = async (ctx, id) => Object.fromEntries((await ctx.admin.query('select memo_code, credit_minor from public.ledger_entries where payment_id = $1 and credit_minor > 0', [id])).rows.map((r) => [r.memo_code, r.credit_minor]));
const balanced = async (ctx, id) => {
  const l = await row(ctx, 'select sum(debit_minor)::bigint as d, sum(credit_minor)::bigint as c from public.ledger_entries where payment_id = $1', [id]);
  assert.equal(l.d, l.c);
};

export const tests = [
  {
    name: 'the check: at 0 nothing is added; at 30 and 40 the fee is 1% of the part after the job plus VAT; at 100 there is no fee; totals are whole naira',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: PRICE });
      await withVat(ctx, async () => {
        const plain = await check(ctx, w.buyer, q.quoteId, 0);
        const seen = {};
        for (const pct of [0, 30, 40, 100]) seen[pct] = await check(ctx, w.buyer, q.quoteId, pct);
        assert.deepEqual(Object.fromEntries(Object.entries(seen).map(([k, c]) => [k, [c.split.fee_minor, c.split.fee_vat_minor]])), { 0: [0, 0], 30: [70000, 5250], 40: [60000, 4500], 100: [0, 0] });
        assert.equal(seen[100].total_minor, plain.total_minor);
        for (const c of Object.values(seen)) {
          assert.equal(c.vat_minor, plain.vat_minor, 'the VAT on the commission does not move');
          assert.equal(c.total_minor % 100, 0, 'whole naira');
          assert.equal(c.total_minor, c.price_minor + c.vat_minor + c.split.fee_minor + c.split.fee_vat_minor + c.processing_fee_minor);
          assert.doesNotMatch(JSON.stringify(c), /commission|budget|ceiling|vendor/);
        }
        assert.ok(seen[30].processing_fee_minor > plain.processing_fee_minor, 'the fee is part of the gross-up');
        const none = await rpc(ctx, w.buyer, 'select public.buyer_payment_check($1) as r', [q.quoteId]);
        assert.equal(none.split.start_pct, 0, 'an older copy of the app gets an ordinary payment');
      });
    },
  },
  {
    name: 'the invoice carries the line, the books balance, and the vendor share and commission are the same as without a split',
    async run(ctx) {
      await withVat(ctx, async () => {
        const plain = await partsJob(ctx, { start: 0, amount: PRICE });
        const split = await partsJob(ctx, { start: 30, amount: PRICE });
        const [a, b] = [await payment(ctx, plain.payment.payment_id), await payment(ctx, split.payment.payment_id)];
        assert.deepEqual([b.vendor_amount_minor, b.commission_minor, b.vat_minor], [a.vendor_amount_minor, a.commission_minor, a.vat_minor]);
        assert.equal(b.amount_minor, a.amount_minor + 75250);
        assert.equal(b.breakdown_snapshot.total_minor, b.amount_minor);
        assert.deepEqual([b.breakdown_snapshot.staged_fee_minor, b.breakdown_snapshot.staged_fee_vat_minor], [70000, 5250]);
        const l = await lines(ctx, b.id);
        assert.deepEqual([l.staged_fee_rev, l.vat_staged_fee, l.vat], [70000, 5250, a.vat_minor]);
        assert.equal((await lines(ctx, a.id)).staged_fee_rev, undefined);
        await balanced(ctx, a.id);
        await balanced(ctx, b.id);
        const rows = await partRows(ctx, split.bookingId);
        assert.deepEqual(rows.map((r) => [r.stage_pct, r.stage_trigger]), [[30, 'start'], [70, 'done']]);
        assert.equal(rows[0].amount_minor, Math.floor((b.vendor_amount_minor * 30) / 100));
        assert.equal(rows[0].amount_minor + rows[1].amount_minor, b.vendor_amount_minor, 'no kobo is lost');
        const option = split.seen.total_minor;
        assert.equal(option, b.amount_minor + split.seen.processing_fee_minor);
        const boss = await staff(ctx, 'admin_super');
        const vat = await rpc(ctx, boss, "select public.admin_vat_report('day') as r");
        assert.ok(vat.by_source.staged_fee >= 5250);
      });
    },
  },
  {
    name: 'an odd price: part 1 rounds down to a whole kobo and part 2 takes the rest',
    async run(ctx) {
      await partsOn(ctx);
      const r = await row(ctx, 'select public.two_part_plan(10000033, 33, r) as p from public.get_active_rate_settings() r');
      assert.deepEqual([r.p.start_minor, r.p.later_minor], [3300010, 6700023]);
      assert.equal(r.p.start_minor + r.p.later_minor, 10000033);
    },
  },
  {
    name: 'part 1 falls due when the job starts, part 2 when the job is done; at 100 the one payout falls due at the start; at 0 after the job',
    async run(ctx) {
      const states = async (x) => (await partRows(ctx, x.bookingId)).map((p) => p.state);
      const x = await partsJob(ctx, { start: 40 });
      assert.deepEqual(await states(x), ['waiting', 'waiting']);
      await startWork(ctx, x);
      assert.deepEqual(await states(x), ['due', 'waiting']);
      const finance = await staff(ctx, 'admin_finance');
      const [a, b] = await partRows(ctx, x.bookingId);
      await releasePart(ctx, finance, a.id);
      await assert.rejects(releasePart(ctx, finance, b.id), /payout_not_eligible/);
      await finishWork(ctx, x);
      assert.deepEqual(await states(x), ['processing', 'due']);
      const all = await partsJob(ctx, { start: 100 });
      assert.equal((await partRows(ctx, all.bookingId)).length, 1);
      await startWork(ctx, all);
      assert.deepEqual(await states(all), ['due']);
      const none = await partsJob(ctx, { start: 0 });
      await startWork(ctx, none);
      assert.deepEqual(await states(none), ['waiting']);
      await finishWork(ctx, none);
      assert.deepEqual(await states(none), ['due']);
    },
  },
  {
    name: 'the vendor is told once and one line goes in the booking chat, in the app only',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: PRICE });
      const conv = (await row(ctx, "insert into public.conversations (kind, request_id) values ('buyer_vendor', $1) returning id", [w.created.request_id]).catch(async () =>
        row(ctx, "select id from public.conversations where kind = 'buyer_vendor' and request_id = $1", [w.created.request_id]))).id;
      await ctx.admin.query("insert into public.conversation_participants (conversation_id, role, vendor_profile_id, participant_key) values ($1, 'vendor', $2::uuid, 'vendor:' || $2) on conflict do nothing", [conv, q.vendor.profileId]);
      const jobs = async () => (await row(ctx, "select count(*)::int as n from (select id from public.whatsapp_outbox union all select id from public.channel_outbox) o")).n;
      const c = await checkout(ctx, w, q.quoteId, 30);
      const lineRows = async () => (await ctx.admin.query("select body, channel, sender_role, flags->>'hub_channel' as hub from public.messages where conversation_id = $1 and flags ? 'split_note'", [conv])).rows;
      assert.equal((await lineRows()).length, 0, 'nothing before the payment');
      const before = await jobs();
      await confirmPayment(ctx, c.paymentId);
      await confirmPayment(ctx, c.paymentId, 'evt-again');
      const text = 'Buyer chose to release 30% when the job starts and 70% when the job is done';
      assert.deepEqual(await lineRows(), [{ body: text, channel: 'app', sender_role: 'system', hub: 'in_app' }]);
      assert.equal(await jobs(), before, 'nothing goes to WhatsApp');
      const told = await notificationsFor(ctx.admin, q.vendor.userId, 'booking.two_parts');
      assert.equal(told.length, 1);
      assert.match(JSON.stringify(told[0]), /30% when the job starts and 70%/);
    },
  },
  {
    name: 'the choice is not remembered, cannot be made by anyone else or after paying, and stays inside the limits',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: PRICE });
      const first = await checkout(ctx, w, q.quoteId, 40);
      const choose = (who, pct) => rpc(ctx, who, 'select public.buyer_choose_split($1, $2) as r', [first.bookingId, pct]);
      assert.equal((await pay(ctx, w.buyer, first.bookingId, 'service_payment', { confirm: false })).payment_id, first.paymentId, 'the same choice keeps the invoice');
      await choose(w.buyer, 0);
      const plain = await pay(ctx, w.buyer, first.bookingId, 'service_payment', { confirm: false });
      assert.notEqual(plain.payment_id, first.paymentId);
      assert.equal((await payment(ctx, first.paymentId)).status, 'cancelled');
      assert.equal((await payment(ctx, plain.payment_id)).staged_payment_fee_minor, 0);
      for (const bad of [-1, 101]) await assert.rejects(choose(w.buyer, bad), /split_invalid/);
      await withSetting(ctx, 'two_part_max_start', 50, async () => {
        await assert.rejects(choose(w.buyer, 51), /split_invalid/);
        await choose(w.buyer, 50);
        assert.equal((await rpc(ctx, w.buyer, 'select public.buyer_payment_check(null, $1) as r', [first.bookingId])).split.max_pct, 50);
      });
      await withSetting(ctx, 'two_part_fee_pct', 2, async () => assert.equal((await rpc(ctx, w.buyer, 'select public.buyer_payment_check(null, $1, 50) as r', [first.bookingId])).split.fee_minor, 100000));
      await assert.rejects(choose(q.vendor, 10), /not_authorised/);
      await ctx.admin.query('update public.bookings set job_price_minor = $2 where id = $1', [first.bookingId, PRICE + 100000]);
      assert.equal((await row(ctx, 'select payout_plan from public.bookings where id = $1', [first.bookingId])).payout_plan, null, 'a new price clears it');
      await choose(w.buyer, 20);
      await partsOff(ctx);
      await assert.rejects(choose(w.buyer, 20), /split_off/);
      assert.equal((await rpc(ctx, w.buyer, 'select public.buyer_payment_check(null, $1, 20) as r', [first.bookingId])).split, null);
      const off = await pay(ctx, w.buyer, first.bookingId, 'service_payment');
      assert.equal((await payment(ctx, off.payment_id)).breakdown_snapshot.payout_plan, undefined, 'the switch is off: an ordinary invoice');
      await partsOn(ctx);
      await assert.rejects(choose(w.buyer, 20), /payment_not_allowed_now/);
    },
  },
  {
    name: 'after a visit the split is on what is left to pay; the visit fee itself is never split',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      await visitDone(ctx, x.vendor, x.bookingId);
      await sendJobPrice(ctx, x.vendor, x.bookingId, PRICE + FEE);
      await acceptJobPrice(ctx, w.buyer, x.bookingId);
      const seen = await rpc(ctx, w.buyer, 'select public.buyer_payment_check(null, $1, 25) as r', [x.bookingId]);
      assert.deepEqual([seen.price_minor, seen.split.fee_minor], [PRICE, 75000]);
      await rpc(ctx, w.buyer, 'select public.buyer_choose_split($1, 25) as r', [x.bookingId]);
      await pay(ctx, w.buyer, x.bookingId, 'inspection_balance');
      const rows = (await ctx.admin.query('select stage, stage_no, stage_pct from public.payouts where booking_id = $1 order by stage, stage_no', [x.bookingId])).rows;
      assert.deepEqual(rows.map((r) => [r.stage, r.stage_no, r.stage_pct]), [['inspection_balance', 1, 25], ['inspection_balance', 2, 75], ['inspection_fee', 1, null]]);
    },
  },
  {
    name: 'who sees what: the buyer never sees vendor amounts, the admin list has references and amounts only, and the vendor hears the price without the fee',
    async run(ctx) {
      const x = await partsJob(ctx, { start: 40, amount: PRICE });
      const mine = await rpc(ctx, x.buyer, 'select public.booking_payout_parts($1) as r', [x.bookingId]);
      assert.deepEqual(mine.parts.map((p) => [p.pct, p.job_minor]), [[40, 4000000], [60, 6000000]]);
      assert.doesNotMatch(JSON.stringify(mine), /gross_minor|net_minor|commission/);
      const theirs = await rpc(ctx, x.vendor, 'select public.booking_payout_parts($1) as r', [x.bookingId]);
      for (const p of theirs.parts) assert.equal(p.net_minor, p.gross_minor - p.payout_fee_minor);
      assert.ok(theirs.parts.every((p) => p.payout_fee_minor > 0), 'each part is its own transfer with its own fee');
      const earned = (await rpc(ctx, x.vendor, 'select public.vendor_list_earnings() as r')).filter((p) => p.part_no);
      assert.deepEqual(earned.map((p) => p.part_pct).sort(), [40, 60]);
      const told = JSON.stringify(await notificationsFor(ctx.admin, x.vendor.userId, 'booking.paid'));
      assert.match(told, /100,000/);
      for (const role of ['admin_super', 'admin_operations', 'admin_finance', 'admin_readonly']) await rpc(ctx, await staff(ctx, role), 'select public.admin_get_staged_payout() as r');
      const page = await rpc(ctx, await staff(ctx, 'admin_super'), 'select public.admin_get_staged_payout() as r');
      assert.deepEqual([page.on, page.fee_pct, page.max_pct], [true, 1, 100]);
      const line = page.bookings.find((b) => b.payment_id === x.payment.payment_id);
      assert.deepEqual([line.start_pct, line.job_minor, line.fee_minor, line.parts.map((p) => p.state)], [40, PRICE, 60000, ['waiting', 'waiting']]);
      assert.ok(line.request_ref);
      assert.deepEqual(Object.keys(line).sort(), ['fee_minor', 'fee_vat_minor', 'job_minor', 'paid_at', 'parts', 'payment_id', 'request_ref', 'start_pct']);
      await assert.rejects(rpc(ctx, x.buyer, 'select public.admin_get_staged_payout() as r'), /permission_denied/);
      await assert.rejects(rpc(ctx, await staff(ctx, 'admin_support'), 'select public.admin_get_staged_payout() as r'), /permission_denied/);
      const open = (await ctx.admin.query(`select proname from pg_proc p where pronamespace = 'public'::regnamespace and proname in
        ('two_part_plan', 'announce_split', 'buyer_choose_split', 'buyer_payment_check', 'buyer_checkout_quote') and has_function_privilege('anon', p.oid, 'execute')`)).rows;
      assert.deepEqual(open, []);
      await partsOff(ctx);
    },
  },
];
