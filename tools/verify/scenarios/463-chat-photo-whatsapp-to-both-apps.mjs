import assert from 'node:assert/strict';
import { FILES, NOTICE, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'A photo sent on WhatsApp shows in both app chats; its sender is told received, being checked, delivered, in that order';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

export const tests = [
  ...[['vendor', 'buyer'], ['buyer', 'vendor']].map(([from, to]) => ({
    name: `${from} on WhatsApp to ${to}: stored first, then checked, then both sides see it`,
    async run(c) {
      const mine = (await c.inbox(from)).length;
      const theirs = (await c.inbox(to)).length;
      const { row, text } = await c.fromPhone(from, FILES.jpg());
      assert.ok(row, text);
      assert.deepEqual([row.source, row.sender_role, row.status], ['whatsapp', from, 'scanning']);
      assert.match(text, /^We received your photo\. It is being checked/);
      assert.match(text, /This uses 3 of your messages\./);
      assert.doesNotMatch(text, /✓|Sent to|delivered/);
      assert.equal((await c.inbox(to)).length, theirs, 'the other side hears nothing yet');
      assert.equal((await c.seen(from, row.id)).file.status, 'scanning');
      await c.check(row.id);
      const told = (await c.inbox(from)).slice(mine).map((m) => m.payload.body);
      assert.equal(told.length, 2);
      assert.equal(told[1], 'Your photo was delivered.');
      assert.match((await c.inbox(to)).at(-1).payload.body, NOTICE);
      for (const side of [from, to]) assert.deepEqual([(await c.seen(side, row.id)).file.status, await c.canOpen(side, row.storage_path)], ['clean', true]);
    },
  })),
  {
    name: 'the same WhatsApp message twice makes one photo and one charge',
    async run(c) {
      const used = await c.used('vendor');
      const count = (await c.rows()).length;
      await c.open('vendor');
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      const again = (await c.admin.query('select public.whatsapp_media_check($1, $2, $3) as r', [c.phones.vendor.id, 'image', row.source_ref]).catch((e) => e));
      assert.match(again.message ?? '', /service_role_only/, 'only the server asks');
      const replay = await c.phones.vendor.send({ type: 'image', image: { id: 'gone', mime_type: 'image/jpeg' } }, { wamid: row.source_ref });
      assert.equal(replay.text, '');
      assert.deepEqual([(await c.rows()).length, await c.used('vendor')], [count + 1, used + 3]);
    },
  },
  {
    name: 'a reply that asks who a photo is for comes with the right chat: "reply" then a photo is not the end of the reply',
    async run(c) {
      await c.phones.vendor.tap(`relay:reply:${c.conversationId}`, 'Reply');
      const { row, text } = await c.fromPhone('vendor', FILES.jpg(), { open: false });
      assert.ok(row, text);
      assert.doesNotMatch(text, /Support chat closed/);
    },
  },
];
