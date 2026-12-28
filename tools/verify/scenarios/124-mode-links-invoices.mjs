import { readFileSync } from 'node:fs';
/**
 * Scenario 124: notifications stay in their own mode, links open real pages, and buyer mode
 * lists only the buyer's own payments with the request on each one.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, newBuyer, pay } from '../p13x-fixtures.mjs';

export const title = 'Notification modes, link repair, and buyer-only invoice lists';

const insertNote = (admin, user, eventType, url, extra = {}) =>
  admin.query(
    `insert into public.notifications (user_id, event_type, title, body, url, data${extra.mode ? ', mode' : ''})
     values ($1, $2, 't', 'b', $3, $4::jsonb${extra.mode ? ', $5' : ''}) returning mode, url`,
    extra.mode
      ? [String(user), eventType, url, JSON.stringify(extra.data ?? {}), extra.mode]
      : [String(user), eventType, url, JSON.stringify(extra.data ?? {})],
  );
const feed = async (ctx, user, mode) =>
  (await call(ctx.as, user, 'select public.notification_list($1, 100, 0) as r', [mode])).rows[0].r.items;

export const tests = [
  {
    name: 'a vendor\'s new lead, buyer reply, accepted quote and visit notices never enter the same person\'s buyer feed',
    async run(ctx) {
      const u = await newBuyer(ctx.admin);
      const lead = (await insertNote(ctx.admin, u, 'vendor_lead', '/vendor/leads/')).rows[0];
      const chat = (await insertNote(ctx.admin, u, 'chat_message', '/vendor/chat/open/?id=x')).rows[0];
      const acc = (await insertNote(ctx.admin, u, 'quote_accepted', '/app/')).rows[0];
      await ctx.admin.query(
        `select public.notify_vendor_booking_event($1::uuid, 'quote_accepted', 'Your quote was accepted', 'b', '/vendor/bookings/', '{}'::jsonb)`, [u]);
      assert.equal(lead.mode, 'vendor');
      assert.equal(chat.mode, 'vendor');
      assert.equal(acc.mode, 'vendor');
      const buyerFeed = await feed(ctx, u, 'buyer');
      assert.equal(buyerFeed.length, 0, 'nothing for the vendor side shows in buyer mode');
      assert.equal((await feed(ctx, u, 'vendor')).length, 4);
    },
  },
  {
    name: 'a buyer notice stays buyer, an account notice stays account, and a mislabelled buyer row that points at /vendor/ is moved',
    async run(ctx) {
      const u = await newBuyer(ctx.admin);
      assert.equal((await insertNote(ctx.admin, u, 'request_closed', '/app/requests/')).rows[0].mode, 'buyer');
      assert.equal((await insertNote(ctx.admin, u, 'plan_changed', '/app/plan/', { mode: 'account' })).rows[0].mode, 'account');
      assert.equal((await insertNote(ctx.admin, u, 'vendor_status', '/vendor/', { mode: 'buyer' })).rows[0].mode, 'vendor');
      const noUrlVendor = (await ctx.admin.query(
        `insert into public.notifications (user_id, event_type, title, body) values ($1, 'vendor_status', 't', 'b') returning mode`, [u])).rows[0];
      assert.equal(noUrlVendor.mode, 'vendor');
    },
  },
  {
    name: 'old notification links are repaired: request page, claims, invoice, bank account, help',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q1 = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q1);
      const reqId = (await ctx.admin.query(
        'select m.request_id from public.bookings b join public.missions m on m.id = b.mission_id where b.id = $1', [bookingId])).rows[0].request_id;
      const u = await newBuyer(ctx.admin);
      const fromBooking = (await insertNote(ctx.admin, u, 'booking_cancelled', '/app/requests/detail/?id={{booking_id}}', { data: { booking_id: bookingId } })).rows[0];
      assert.equal(fromBooking.url, `/app/request/open/?id=${reqId}`);
      const fromUrl = (await insertNote(ctx.admin, u, 'booking_cancelled', `/app/requests/detail/?id=${bookingId}`)).rows[0];
      assert.equal(fromUrl.url, `/app/request/open/?id=${reqId}`);
      const none = (await insertNote(ctx.admin, u, 'booking_cancelled', '/app/requests/detail/?id={{booking_id}}')).rows[0];
      assert.equal(none.url, '/app/requests/');
      assert.equal((await insertNote(ctx.admin, u, 'payment_issue', '/app/claims/')).rows[0].url, '/app/disputes/');
      assert.equal((await insertNote(ctx.admin, u, 'payment_ok', '/app/invoice/?id=abc')).rows[0].url, '/checkout/?id=abc');
      assert.equal((await insertNote(ctx.admin, u, 'vendor_status', '/vendor/bank-account/')).rows[0].url, '/vendor/account/payout/');
      assert.equal((await insertNote(ctx.admin, u, 'request_closed', '/app/requests/')).rows[0].url, '/app/requests/');
    },
  },
  {
    name: 'buyer mode lists only the buyer\'s own payments, a vendor sees none of them there, and each carries its request',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q1 = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q1);
      const paid = await pay(ctx, w.buyer, bookingId, 'inspection_fee');

      const vendorSees = (await call(ctx.as, q1.vendor, 'select public.buyer_list_payments() as r')).rows[0].r;
      assert.equal(vendorSees.length, 0, 'the vendor on the payment does not see the buyer\'s payment in buyer mode');
      assert.equal((await call(ctx.as, q1.vendor, 'select public.buyer_list_claims() as r')).rows[0].r.length, 0);

      const mine = (await call(ctx.as, w.buyer, 'select public.buyer_list_payments() as r')).rows[0].r;
      assert.equal(mine.length, 1);
      assert.equal(mine[0].id, paid.payment_id);
      assert.ok(mine[0].request_ref, 'unique request number');
      assert.ok(mine[0].request_id, 'link target');
      assert.ok(mine[0].service_label, 'service name');
      assert.equal(mine[0].lock_reason, null);

      const other = await newBuyer(ctx.admin);
      assert.equal((await call(ctx.as, other, 'select public.buyer_list_payments() as r')).rows[0].r.length, 0);

      const inv = (await call(ctx.as, w.buyer, 'select public.get_payment_invoice($1) as r', [paid.payment_id])).rows[0].r;
      assert.equal(inv.request_ref, mine[0].request_ref);
      assert.equal(inv.request_id, mine[0].request_id);
    },
  },
  {
    name: 'credit, plan and fee-difference invoices carry the side they were bought on, both ways, for one person with both modes',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q1 = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const who = q1.vendor; // a vendor who also buys
      const make = async (purpose, mode) => (await call(ctx.as, who, 'select public.create_payment_invoice($1, $2::jsonb, $3) as r', [purpose, '{}', mode])).rows[0].r.payment_id;
      const want = {
        [await make('credit_topup', 'vendor')]: 'vendor',
        [await make('credit_topup', 'buyer')]: 'buyer',
        [await make('vendor_pro', 'vendor')]: 'vendor',
        [await make('buyer_starter', 'buyer')]: 'buyer',
      };
      for (const [parent, side] of Object.entries(want)) {
        const { rows } = await ctx.admin.query(`insert into public.payments (buyer_user_id, provider, purpose, amount_minor, currency, status, description, parent_payment_id)
          values ($1, 'flutterwave', 'fee_topup', 5000, 'NGN', 'pending', 'Processing fee difference', $2) returning id`, [who.userId, parent]);
        want[rows[0].id] = side;
      }
      // A plan added in Admin is bought with the general purpose.
      for (const mode of ['buyer', 'vendor']) {
        const { rows } = await ctx.admin.query(`insert into public.payments (buyer_user_id, provider, purpose, amount_minor, currency, status, description, meta)
          values ($1, 'flutterwave', 'plan', 900000, 'NGN', 'paid', 'Plan', jsonb_build_object('mode', $2::text)) returning id`, [who.userId, mode]);
        want[rows[0].id] = mode;
      }
      const list = (await call(ctx.as, who, 'select public.buyer_list_payments() as r')).rows[0].r;
      assert.deepEqual(Object.fromEntries(list.map((p) => [p.id, p.side]).sort()), Object.fromEntries(Object.entries(want).sort()));
      for (const [id, side] of Object.entries(want)) assert.equal((await call(ctx.as, who, 'select public.get_payment_invoice($1) as r', [id])).rows[0].r.side, side);
      await assert.rejects(call(ctx.as, who, 'select public.payment_side($1)', [list[0].id]), /permission denied/);
      const sql = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000378_invoice_side${end}`, import.meta.url), 'utf8');
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal('side' in (await call(ctx.as, who, 'select public.buyer_list_payments() as r')).rows[0].r[0], false);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.ok((await call(ctx.as, who, 'select public.buyer_list_payments() as r')).rows[0].r[0].side);
    },
  },
  {
    name: 'a refunded payment is locked and cannot be paid again; an unpaid invoice on a closed booking is locked',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q1 = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q1);
      const paid = await pay(ctx, w.buyer, bookingId, 'inspection_fee');
      await ctx.admin.query(`update public.payments set status = 'refunded' where id = $1`, [paid.payment_id]);
      const inv = (await call(ctx.as, w.buyer, 'select public.get_payment_invoice($1) as r', [paid.payment_id])).rows[0].r;
      assert.equal(inv.lock_reason, 'refunded');
      await assert.rejects(call(ctx.as, w.buyer, 'select public.prepare_payment_attempt($1)', [paid.payment_id]), /invoice_not_payable/);

      const w2 = await makeWorld(ctx);
      const q2 = await addQuote(ctx, w2, { type: 'inspection', amount: FEE });
      const b2 = await choose(ctx, w2, q2);
      const open = await pay(ctx, w2.buyer, b2.bookingId, 'inspection_fee', { confirm: false });
      await ctx.admin.query(`update public.bookings set current_stage = 'cancelled' where id = $1`, [b2.bookingId]);
      const inv2 = (await call(ctx.as, w2.buyer, 'select public.get_payment_invoice($1) as r', [open.payment_id])).rows[0].r;
      assert.equal(inv2.lock_reason, 'booking_closed');
      await assert.rejects(call(ctx.as, w2.buyer, 'select public.prepare_payment_attempt($1)', [open.payment_id]), /invoice_not_payable/);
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
