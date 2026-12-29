import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { chat, reached } from '../p41-fixtures.mjs';
import { writes } from '../p40-fixtures.mjs';
import { waPhone } from '../wa-client.mjs';
export const title = 'BLOCK, UNBLOCK and REPORT as WhatsApp replies, through the real webhook code; STOP and a staff takeover still come first';

async function phones(ctx, c) {
  const open = async (id) => waPhone(ctx.admin, { waId: (await ctx.admin.query('select phone_e164 as p from public.whatsapp_identities where id = $1', [id])).rows[0].p.slice(1) });
  return { buyer: await open(c.buyerPhone), vendor: await open(c.vendorPhone) };
}
/** The provider's id of the last chat message that reached this phone. */
async function lastChatMessage(ctx, identityId) {
  const wamid = `wamid.${randomUUID()}`;
  const r = await ctx.admin.query("update public.whatsapp_outbox set status = 'sent', provider_wamid = $2 where id = (select id from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'relay:%' order by created_at desc limit 1) returning id", [identityId, wamid]);
  assert.equal(r.rowCount, 1);
  return wamid;
}
const swipe = (p, body, id) => p.send({ type: 'text', text: { body }, context: { id } });
const blocks = async (ctx, c) => (await ctx.admin.query('select count(*)::int as n from public.chat_blocks where conversation_id = $1 and lifted_at is null', [c.conversationId])).rows[0].n;

export const tests = [
  {
    name: 'a vendor swipes a message and replies BLOCK: confirmed, the buyer is told only the neutral line, UNBLOCK undoes it',
    async run(ctx) {
      const c = await chat(ctx);
      const p = await phones(ctx, c);
      try {
        await writes(ctx, c, 'buyer', 'Are you free today?');
        const wamid = await lastChatMessage(ctx, c.vendorPhone);
        assert.match((await swipe(p.vendor, ' block ', wamid)).text, /^Done\. You will not get chat messages from this person any more\. Your bookings, payments and refunds continue\. Reply UNBLOCK/);
        assert.equal(await blocks(ctx, c), 1);
        const before = await reached(ctx, c, 'vendor');
        assert.equal((await writes(ctx, c, 'buyer', 'Hello?')).error, 'chat_unavailable');
        assert.deepEqual(await reached(ctx, c, 'vendor'), before);
        assert.match((await swipe(p.vendor, 'BLOCK', wamid)).text, /already blocked/);
        assert.match((await p.vendor.say('unblock')).text, /^Done\. You and this person can chat again\.$/);
        assert.equal(await blocks(ctx, c), 0);
        // The word itself never becomes a chat message.
        assert.equal((await ctx.admin.query("select count(*)::int as n from public.messages where conversation_id = $1 and body ~* 'block'", [c.conversationId])).rows[0].n, 0);
      } finally { await p.buyer.close(); await p.vendor.close(); }
    },
  },
  {
    name: 'a buyer replies REPORT: it reaches the staff queue with the message, and the vendor is not told',
    async run(ctx) {
      const c = await chat(ctx);
      const p = await phones(ctx, c);
      try {
        await ctx.admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', 'true'::jsonb) where plan_id = 'plan_buyer_free'");
        await writes(ctx, c, 'vendor', 'I can come at ten');
        const wamid = await lastChatMessage(ctx, c.buyerPhone);
        const before = await reached(ctx, c, 'vendor');
        assert.match((await swipe(p.buyer, 'Report', wamid)).text, /^Thank you\. Our team will look at this chat\. The other person is not told\./);
        assert.deepEqual(await reached(ctx, c, 'vendor'), before);
        const [r] = (await ctx.admin.query('select r.*, m.body from public.conversation_abuse_reports r left join public.messages m on m.id = r.message_id where r.conversation_id = $1', [c.conversationId])).rows;
        assert.deepEqual([r.source, r.reporter_role, r.reported_role, r.status, r.body], ['whatsapp', 'buyer', 'vendor', 'open', 'I can come at ten']);
      } finally { await p.buyer.close(); await p.vendor.close(); }
    },
  },
  {
    name: 'a swipe on something that is not a chat message asks who is meant; with no chat the word is an ordinary message',
    async run(ctx) {
      const c = await chat(ctx);
      const p = await phones(ctx, c);
      try {
        assert.match((await swipe(p.vendor, 'BLOCK', 'wamid.not-a-chat')).text, /Swipe right on a message from that person and reply BLOCK\./);
        assert.equal(await blocks(ctx, c), 0);
        for (const word of ['BLOCK', 'UNBLOCK', 'REPORT']) assert.doesNotMatch((await p.vendor.say(word)).text, /^Done|Thank you\. Our team/);
        assert.doesNotMatch((await p.vendor.say('please block the road')).text, /^Done|Swipe right/);
        assert.equal(await blocks(ctx, c), 0);
      } finally { await p.buyer.close(); await p.vendor.close(); }
    },
  },
  {
    name: 'STOP still opts out of everything, and while staff hold the chat the words wait for staff',
    async run(ctx) {
      const c = await chat(ctx);
      const p = await phones(ctx, c);
      try {
        await writes(ctx, c, 'vendor', 'Hello');
        const toBuyer = await lastChatMessage(ctx, c.buyerPhone);
        await p.buyer.say('HELP');
        const staff = await createAdmin(ctx.admin, 'admin_support');
        assert.equal((await ctx.admin.query('update public.threads set human_controlled = true, human_controlled_by = $2 where whatsapp_identity_id = $1', [c.buyerPhone, staff.userId])).rowCount, 1);
        assert.doesNotMatch((await swipe(p.buyer, 'BLOCK', toBuyer)).text, /^Done/);
        assert.equal(await blocks(ctx, c), 0);
        await writes(ctx, c, 'buyer', 'Hello');
        const wamid = await lastChatMessage(ctx, c.vendorPhone);
        assert.match((await swipe(p.vendor, 'STOP', wamid)).text, /opted out|unsubscribed|will not|stop/i);
        assert.equal(await blocks(ctx, c), 0);
        assert.ok((await p.vendor.identity()).opted_out_at);
      } finally { await p.buyer.close(); await p.vendor.close(); }
    },
  },
];
