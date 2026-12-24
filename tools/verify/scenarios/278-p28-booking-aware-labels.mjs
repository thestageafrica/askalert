import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asAnon, asUser, newUser, staffUser } from '../p24x-fixtures.mjs';
import { makeChat } from '../p23x-fixtures.mjs';

export const title = 'One booking-state rule: contact sharing opens on payment and closes on cancellation or refund';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const sharing = (as, who, conv) =>
  asUser(as, who.userId ?? who, 'select public.conversation_contact_sharing($1) as r', [conv]).then((r) => r.rows[0].r.open);
const cards = async (admin, conv) =>
  (await admin.query("select count(*)::int as n from public.messages where conversation_id = $1 and flags->>'system' = 'address_card'", [conv])).rows[0].n;

async function visit(ctx) {
  const chat = await makeChat(ctx, { involvement: 'relay' });
  const id = (
    await ctx.admin.query(
      `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
       values ($1, $2, $3, 'plumbing', 500000, '2027-01-05T09:00:00Z') returning id`,
      [chat.requestId, chat.buyer.userId ?? chat.buyer, chat.vendor.profileId],
    )
  ).rows[0].id;
  return { ...chat, visitId: id };
}
const payment = async (admin, c, status = 'pending') =>
  (
    await admin.query(
      `insert into public.payments (id, inspection_booking_id, buyer_user_id, vendor_profile_id, purpose, amount_minor, status)
       values ($1, $2, $3, $4, 'inspection_fee', 500000, $5) returning id`,
      [randomUUID(), c.visitId, c.buyer.userId ?? c.buyer, c.vendor.profileId, status],
    )
  ).rows[0].id;
const setPayment = (admin, id, status) => admin.query('update public.payments set status = $2 where id = $1', [id, status]);
const setVisit = (admin, id, state) => admin.query('update public.inspection_bookings set state = $2 where id = $1', [id, state]);

export const tests = [
  {
    name: 'private before payment, open once paid, for both sides',
    async run(ctx) {
      const { admin, as } = ctx;
      const c = await visit(ctx);
      const pay = await payment(admin, c);
      for (const who of [c.buyer, c.vendor]) assert.equal(await sharing(as, who, c.conversationId), false);
      await setPayment(admin, pay, 'paid');
      for (const who of [c.buyer, c.vendor]) assert.equal(await sharing(as, who, c.conversationId), true);
      assert.equal(await cards(admin, c.conversationId), 1);
    },
  },
  {
    name: 'a cancelled, missed or declined visit and a full refund close it; a part refund does not',
    async run(ctx) {
      const { admin, as } = ctx;
      const c = await visit(ctx);
      const pay = await payment(admin, c);
      await setPayment(admin, pay, 'paid');
      for (const state of ['CANCELLED', 'DECLINED', 'EXPIRED', 'VENDOR_NO_SHOW', 'BUYER_NO_SHOW']) {
        await setVisit(admin, c.visitId, state);
        assert.equal(await sharing(as, c.buyer, c.conversationId), false, state);
      }
      await setVisit(admin, c.visitId, 'SCHEDULED');
      await setPayment(admin, pay, 'refunded');
      assert.equal(await sharing(as, c.vendor, c.conversationId), false, 'refunded');
      await setPayment(admin, pay, 'partially_refunded');
      assert.equal(await sharing(as, c.vendor, c.conversationId), true, 'part refund');
    },
  },
  {
    name: 'no address card for a payment on a cancelled visit',
    async run(ctx) {
      const { admin } = ctx;
      const c = await visit(ctx);
      const pay = await payment(admin, c);
      await setVisit(admin, c.visitId, 'CANCELLED');
      await setPayment(admin, pay, 'paid');
      assert.equal(await cards(admin, c.conversationId), 0);
    },
  },
  {
    name: 'only the people in the chat may ask',
    async run(ctx) {
      const { admin, as } = ctx;
      const c = await visit(ctx);
      for (const who of [await newUser(admin), await staffUser(admin, 'admin_super')]) {
        await assert.rejects(sharing(as, who, c.conversationId), /forbidden/);
      }
      await assert.rejects(asAnon(as, 'select public.conversation_contact_sharing($1)', [c.conversationId]), /permission denied/);
      await assert.rejects(
        asUser(as, c.buyer.userId ?? c.buyer, 'select public.conversation_paid_booking($1)', [c.conversationId]),
        /permission denied/,
      );
    },
  },
  {
    name: 'the rollback removes the new functions and re-applies cleanly',
    async run({ admin }) {
      await admin.query(sqlFile('rollbacks', '20261211000220_paid_booking_rule.down.sql'));
      assert.equal((await admin.query("select to_regprocedure('public.conversation_contact_sharing(uuid)') as f")).rows[0].f, null);
      await admin.query(sqlFile('migrations', '20261211000220_paid_booking_rule.sql'));
    },
  },
];
