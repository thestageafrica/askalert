import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chat, one, reached, refused } from '../p41-fixtures.mjs';
import { client, outbox, quiet, writes } from '../p40-fixtures.mjs';
export const title = 'Blocking a person in a chat: nothing more from them, a neutral line for them, and it can be undone';

export const tests = [
  {
    name: 'after a block the other side cannot write, in the app or from WhatsApp, and the blocker gets nothing',
    async run(ctx) {
      for (const [blocker, blocked] of [['vendor', 'buyer'], ['buyer', 'vendor']]) {
        const c = await chat(ctx);
        await c.say(blocked, 'Good morning');
        assert.equal((await c.block(blocker)).state, 'blocked_by_me');
        const before = await reached(ctx, c, blocker);
        await refused(c.say(blocked, 'Are you there?'), 'chat_unavailable');
        const r = await writes(ctx, c, blocked, 'Are you there?');
        assert.deepEqual([r.status, r.error], ['failed', 'chat_unavailable']);
        assert.deepEqual(await reached(ctx, c, blocker), before);
        // The blocked person learns nothing but that the other is not available.
        assert.equal(await c.state(blocked), 'unavailable');
        await refused(c.say(blocker, 'Hello'), 'chat_blocked_by_you');

        assert.equal((await c.block(blocker, false)).state, 'open');
        assert.equal((await c.say(blocked, 'Good to talk again')).ok, true);
      }
    },
  },
  {
    name: 'a message written straight to the table, a photo and the assistant are stopped too',
    async run(ctx) {
      const c = await chat(ctx);
      await c.block('vendor');
      await refused(ctx.admin.query("insert into public.messages (conversation_id, sender_role, channel, direction, kind, body) values ($1, 'buyer', 'app', 'in', 'text', 'x')", [c.conversationId]), 'chat_unavailable');
      const rule = async (role) => (await ctx.admin.query('select public.conversation_chat_block($1, $2) as r', [c.conversationId, role])).rows[0].r;
      assert.equal(await rule('agent'), 'chat_unavailable');
      assert.equal(await rule('buyer'), 'chat_unavailable');
      const wamid = `wamid.${randomUUID()}`;
      await ctx.admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status, provider_wamid) values ($1, $2, $3, 'sent', $4)",
        [c.buyerPhone, `relay:${randomUUID()}`, JSON.stringify({ kind: 'text', body: 'x', conversationId: c.conversationId }), wamid]);
      const photo = (await client(ctx).rpc('whatsapp_media_check', { p_identity_id: c.buyerPhone, p_kind: 'image', p_ref: randomUUID(), p_context_wamid: wamid, p_conversation_id: null })).data;
      assert.deepEqual([photo.allowed, photo.reason], [false, 'chat_unavailable']);
      // Messages from the system and from staff still arrive.
      await ctx.admin.query("insert into public.messages (conversation_id, sender_role, channel, direction, kind, body) values ($1, 'system', 'app', 'out', 'system', 'Visit moved')", [c.conversationId]);
    },
  },
  {
    name: 'a message that was waiting for the morning is not sent once its writer is blocked',
    async run(ctx) {
      const c = await chat(ctx);
      await quiet(ctx, c.vendorUser, true);
      assert.equal((await writes(ctx, c, 'buyer', 'Can you come tomorrow?')).status, 'sent');
      assert.equal((await outbox(ctx, c.vendorPhone)).at(-1).status, 'queued');
      await c.block('vendor');
      const row = (await outbox(ctx, c.vendorPhone)).at(-1);
      assert.deepEqual([row.status, row.error], ['skipped', 'chat_blocked']);
    },
  },
  {
    name: 'the block is between two people: it covers their other chats, and other people are not touched',
    async run(ctx) {
      const c = await chat(ctx);
      const other = await chat(ctx);
      await c.block('vendor');
      assert.equal((await other.say('buyer', 'Hello')).ok, true);
      // A second chat of the same two people, about another request.
      const second = (await ctx.admin.query("insert into public.conversations (kind, request_id) values ('buyer_vendor', $1) returning id", [other.requestId])).rows[0].id;
      await ctx.admin.query('insert into public.conversation_participants (conversation_id, role, user_id, vendor_profile_id, participant_key) select $1, role, user_id, vendor_profile_id, participant_key from public.conversation_participants where conversation_id = $2', [second, c.conversationId]);
      assert.equal((await ctx.admin.query("select public.conversation_chat_block($1, 'buyer') as r", [second])).rows[0].r, 'chat_unavailable');
    },
  },
  {
    name: 'the Blocked list shows only my own blocks, with no contact details, and I can remove one there',
    async run(ctx) {
      const c = await chat(ctx);
      await c.block('buyer');
      const list = await one(c.as('buyer', 'select public.chat_blocked_list() as r'));
      assert.equal(list.length, 1);
      assert.deepEqual(Object.keys(list[0]).sort(), ['about', 'blocked_at', 'conversation_id', 'id', 'mode', 'name']);
      assert.doesNotMatch(JSON.stringify(list), /\+?234\d|@/);
      assert.deepEqual(await one(c.as('vendor', 'select public.chat_blocked_list() as r')), []);
      assert.equal(await one(c.as('vendor', 'select public.chat_block_remove($1) as r', [list[0].id])), false);
      assert.equal(await one(c.as('buyer', 'select public.chat_block_remove($1) as r', [list[0].id])), true);
      assert.equal(await c.state('vendor'), 'open');
    },
  },
  {
    name: 'the daily limit is a setting; strangers and signed-out visitors can do nothing',
    async run(ctx) {
      const c = await chat(ctx);
      await ctx.admin.query("update public.price_settings set value_minor = 1 where key = 'chat_blocks_per_day'");
      await c.block('buyer');
      await c.block('buyer');
      await c.block('buyer', false);
      await refused(c.block('buyer'), 'block_limit');
      await ctx.admin.query("update public.price_settings set value_minor = 10 where key = 'chat_blocks_per_day'");
      const stranger = await chat(ctx);
      await refused(stranger.as('buyer', 'select public.chat_block_set($1, true)', [c.conversationId]), 'not_authorised');
      await refused(stranger.as('buyer', 'select public.chat_talk_state($1)', [c.conversationId]), 'not_authorised');
      for (const sql of ['public.chat_blocked_list()', `public.chat_block_set('${c.conversationId}', true)`, `public.whatsapp_chat_word('${c.buyerPhone}', 'block')`]) {
        await refused(ctx.as({ role: 'anon' }, (q) => q.query(`select ${sql}`)), 'permission denied');
      }
      for (const sql of [`public.whatsapp_chat_word('${c.buyerPhone}', 'block')`, `public.chat_side_keys('${c.conversationId}', 'buyer')`, `public.chat_block_apply('${c.conversationId}', 'buyer', true, 'app')`]) {
        await refused(c.as('buyer', `select ${sql}`), 'permission denied');
      }
      await refused(c.as('buyer', 'select * from public.chat_blocks'), 'permission denied');
    },
  },
];
