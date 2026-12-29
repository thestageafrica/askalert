import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FEE, booking, call, eventKeys, inspectionBookingWithFeePaid, makeWorld, notificationsFor } from '../p13x-fixtures.mjs';
import { outbox, phone, quiet, sendBooking } from '../p40-fixtures.mjs';
export const title = 'A block or a paused chat does not touch bookings, payments, refunds or their notices; migration 436 can be taken back';

export const tests = [
  {
    name: 'the vendor blocks the buyer after the fee is paid: the booking goes on, the refund goes through, and both are told',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      const b = await booking(ctx.admin, x.bookingId);
      const conversation = (await call(ctx.as, w.buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [w.created.request_id, b.vendor_profile_id])).rows[0].r.conversation_id;
      for (const who of [b.vendor_user_id, w.buyer]) await call(ctx.as, who, 'select public.chat_block_set($1, true)', [conversation]);
      const phones = [await phone(ctx, w.buyer), await phone(ctx, b.vendor_user_id)];
      for (const who of [w.buyer, b.vendor_user_id]) await quiet(ctx, who, false);
      await ctx.admin.query('delete from public.whatsapp_outbox');

      await sendBooking(ctx, { bookingId: x.bookingId }, 'inspection_fee_paid');
      for (const p of phones) assert.equal((await outbox(ctx, p)).length, 1, 'booking messages still go to both');

      const r = (await call(ctx.as, w.ops, 'select public.refund_booking_payment($1, $2, $3) as r', [x.feePayment.payment_id, 'vendor_no_show', 'vendor never came'])).rows[0].r;
      assert.deepEqual([r.amount_minor, r.status], [FEE, 'succeeded']);
      assert.ok((await eventKeys(ctx.admin, x.bookingId)).includes('payment_refunded'));
      const told = await notificationsFor(ctx.admin, w.buyer, 'payment.refund');
      assert.equal((told.rows ?? told).length, 1);
    },
  },
  {
    name: 'the rollback removes the blocks and gives the old report table and functions back; applying it again works',
    async run({ admin }) {
      const read = (kind, end) => readFileSync(join(import.meta.dirname, '..', '..', '..', `supabase/${kind}/20261211000436_chat_block_and_report${end}`), 'utf8');
      await admin.query(read('rollbacks', '.down.sql'));
      assert.equal((await admin.query("select to_regclass('public.chat_blocks') as t")).rows[0].t, null);
      assert.equal((await admin.query("select count(*)::int as n from pg_proc where proname in ('chat_block_set', 'whatsapp_chat_word', 'chat_people_block')")).rows[0].n, 0);
      assert.equal((await admin.query("select prosrc ~ 'chat_people_block' as p from pg_proc where proname = 'conversation_chat_block'")).rows[0].p, false);
      await admin.query(read('migrations', '.sql'));
      assert.ok((await admin.query("select to_regclass('public.chat_blocks') as t")).rows[0].t);
    },
  },
];
