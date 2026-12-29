import assert from 'node:assert/strict';
import { bookingWorld, outbox, quiet, relayChat, send, sendBooking, writes } from '../p40-fixtures.mjs';
export const title = 'Quiet hours: booking and chat messages on WhatsApp wait for the morning, a stale one is dropped, payment notices are not held';

/** The held row starts exactly at the end of the person's quiet hours, on the hour. */
const checkHeld = (row, endHour) => {
  const at = new Date(row.not_before);
  assert.equal((at.getUTCHours() + 1) % 24, endHour);
  assert.equal(at.getUTCMinutes(), 0);
  assert.ok(at > new Date());
  assert.equal(row.payload.quietHeld, true);
  assert.equal(row.status, 'queued');
};
const morning = (ctx) => ctx.admin.query("update public.whatsapp_outbox set not_before = now() - interval '1 minute' where not_before is not null");

export const tests = [
  {
    name: 'a booking message in quiet hours waits, then goes; a payment notice goes at once',
    async run(ctx) {
      await ctx.admin.query('delete from public.whatsapp_outbox');
      const x = await bookingWorld(ctx);
      const end = await quiet(ctx, x.vendor.userId, true);
      await quiet(ctx, x.w.buyer, false);
      await sendBooking(ctx, x, 'visit_change_requested');
      const [held] = await outbox(ctx, x.vendorPhone);
      checkHeld(held, end);
      await send(ctx);
      assert.equal((await outbox(ctx, x.vendorPhone))[0].status, 'queued', 'nothing goes at night');
      await morning(ctx);
      assert.equal((await send(ctx)).length, 1);
      assert.equal((await outbox(ctx, x.vendorPhone))[0].status, 'sent');

      await sendBooking(ctx, x, 'inspection_fee_paid');
      const paid = (await outbox(ctx, x.vendorPhone)).at(-1);
      assert.equal(paid.not_before, null);
      assert.equal(paid.payload.quietHeld, undefined);
    },
  },
  {
    name: 'a chat message in quiet hours waits, then goes; with the admin switch off it is not held',
    async run(ctx) {
      await ctx.admin.query('delete from public.whatsapp_outbox');
      const c = await relayChat(ctx);
      const end = await quiet(ctx, c.vendor.userId, true);
      assert.equal((await writes(ctx, c, 'buyer', 'Can you come on Friday?')).delivery, 'app', 'the writer is not told it reached WhatsApp');
      const [held] = await outbox(ctx, c.vendorPhone);
      checkHeld(held, end);
      assert.equal((await send(ctx)).length, 0);
      await morning(ctx);
      const sent = await send(ctx);
      assert.equal(sent.length, 1);
      assert.match(JSON.stringify(sent[0]), /Can you come on Friday\?/);

      await ctx.admin.query("update public.app_settings set value = 'false' where key = 'quiet_hours_whatsapp'");
      await writes(ctx, c, 'buyer', 'Saturday is fine too.');
      assert.equal((await outbox(ctx, c.vendorPhone)).at(-1).not_before, null);
      await ctx.admin.query("update public.app_settings set value = 'true' where key = 'quiet_hours_whatsapp'");
    },
  },
  {
    name: 'one that waited longer than the setting is dropped with a reason, and the writer is told it is in the app',
    async run(ctx) {
      await ctx.admin.query('delete from public.whatsapp_outbox');
      const c = await relayChat(ctx);
      await quiet(ctx, c.vendor.userId, true);
      await quiet(ctx, c.buyerUser, false);
      await writes(ctx, c, 'buyer', 'Hello');
      await morning(ctx);
      await ctx.admin.query("update public.whatsapp_outbox set created_at = now() - interval '13 hours'");
      await ctx.admin.query("update public.price_settings set value_minor = 14 where key = 'whatsapp_held_max_hours'");
      await ctx.as({ role: 'service_role' }, (k) => k.query('select * from public.claim_whatsapp_outbox(0, 5, $1)', ['x']));
      assert.notEqual((await outbox(ctx, c.vendorPhone))[0].error, 'quiet_hours_too_old', 'the setting decides');
      await ctx.admin.query("update public.whatsapp_outbox set status = 'queued', lease_expires_at = null");
      await ctx.admin.query("update public.price_settings set value_minor = 12 where key = 'whatsapp_held_max_hours'");
      const sent = await send(ctx);
      const [row] = await outbox(ctx, c.vendorPhone);
      assert.deepEqual([row.status, row.error], ['skipped', 'quiet_hours_too_old']);
      assert.equal(sent.length, 1);
      assert.match(sent[0].text.body, /saved in the app chat/);
    },
  },
  {
    name: 'the pilot settings still stop a message that waited',
    async run(ctx) {
      for (const [config, want] of [[{ replyMode: 'shadow' }, 'shadow'], [{ replyMode: 'allowlist', allowlist: ['2348000000000'] }, 'skipped'], [{ replyMode: 'off' }, 'skipped']]) {
        await ctx.admin.query('delete from public.whatsapp_outbox');
        const c = await relayChat(ctx);
        await quiet(ctx, c.vendor.userId, true);
        await writes(ctx, c, 'buyer', 'Hello');
        await morning(ctx);
        assert.equal((await send(ctx, config)).length, 0);
        assert.equal((await outbox(ctx, c.vendorPhone))[0].status, want);
      }
    },
  },
];
