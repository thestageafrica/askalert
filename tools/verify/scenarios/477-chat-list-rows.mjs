import assert from 'node:assert/strict';
import { chatPreview, visibleChats } from '../../../apps/web/src/lib/chat/chat-list.ts';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';
import { send } from '../p23x-fixtures.mjs';

export const title = 'Chat list: previews, unread counts, state chips, pinned and archived, the same for buyers and vendors';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const row = async (c, side) => (await c.one(c.user[side], 'select public.hub_list_conversations($1) as r', [side])).find((r) => r.id === c.conversationId);
const mark = (c, side, pinned, archived, mode = side) => c.one(c.user[side], 'select public.conversation_list_mark($1, $2, $3, $4) as r', [c.conversationId, mode, pinned, archived]);

export const tests = [
  {
    name: 'a text, then a photo: each side reads its own preview and unread count, and both see Quoted',
    async run(c) {
      await send(c.as, c.buyer, c.conversationId, 'Can you come on Monday?');
      const vendor = await row(c, 'vendor');
      assert.deepEqual([vendor.last_body, vendor.last_kind, vendor.unread_count, vendor.state_chip], ['Can you come on Monday?', null, 1, 'quoted']);
      const buyer = await row(c, 'buyer');
      assert.deepEqual([buyer.unread_count, buyer.state_chip, buyer.service_slug], [0, 'quoted', vendor.service_slug]);

      const photo = await c.fromApp('vendor', { caption: 'the pipe' });
      await c.check(photo.row.id);
      const seen = await row(c, 'buyer');
      assert.equal(seen.last_kind, 'image');
      assert.deepEqual(chatPreview({ lastText: seen.last_body, lastKind: seen.last_kind }), { icon: 'image', text: 'Photo: the pipe' });

      const voice = await c.fromPhone('vendor', FILES.ogg(3), { mime: 'audio/ogg' });
      await c.check(voice.row.id, { heard: 'on my way' });
      assert.equal((await row(c, 'buyer')).last_kind, 'voice');
    },
  },
  {
    name: 'the state follows the booking: awaiting payment, paid',
    async run(c) {
      const visit = (await c.admin.query(
        `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
         values ($1, $2, $3, 'plumbing', 500000, now() + interval '5 days') returning id`, [c.requestId, c.user.buyer.userId, c.vendor.profileId])).rows[0].id;
      for (const side of ['buyer', 'vendor']) assert.equal((await row(c, side)).state_chip, 'awaiting_payment');
      await c.admin.query('delete from public.inspection_bookings where id = $1', [visit]);
      await c.pay();
      for (const side of ['buyer', 'vendor']) assert.equal((await row(c, side)).state_chip, 'paid');
    },
  },
  {
    name: 'pin and archive are one person\'s own; a new message brings an archived chat back',
    async run(c) {
      await mark(c, 'buyer', true, null);
      assert.deepEqual([(await row(c, 'buyer')).pinned, (await row(c, 'vendor')).pinned], [true, false]);
      await mark(c, 'buyer', null, true);
      const archived = await row(c, 'buyer');
      assert.deepEqual([archived.pinned, archived.archived, (await row(c, 'vendor')).archived], [false, true, false]);
      await send(c.as, c.vendor, c.conversationId, 'I can come on Monday');
      assert.equal((await row(c, 'buyer')).archived, false);
      const count = (await c.admin.query('select count(*)::int as n from public.messages where conversation_id = $1', [c.conversationId])).rows[0].n;
      assert.ok(count >= 4, 'archiving deleted nothing');
      await assert.rejects(() => mark(c, 'buyer', true, null, 'vendor'), /not_authorised/);
    },
  },
  {
    name: 'tabs and search work on the loaded rows',
    async run() {
      const base = { assistant: false, photoUrl: null, state: null, lastText: 'x', lastKind: null, lastAt: '2026-12-01T10:00:00Z', unread: 0, pinned: false, archived: false };
      const rows = [
        { ...base, id: 'a', name: 'Ada Cleaning', chip: 'House · AC servicing', state: 'paid' },
        { ...base, id: 'b', name: 'Bolu', chip: 'Moving', unread: 2, lastAt: '2026-12-02T10:00:00Z' },
        { ...base, id: 'c', name: 'Chi', chip: 'Moving', pinned: true, state: 'awaiting_payment', lastAt: '2026-11-01T10:00:00Z' },
        { ...base, id: 'd', name: 'Old', chip: 'Moving', archived: true },
      ];
      const ids = (view) => visibleChats(rows, { tab: 'all', query: '', archived: false, ...view }).map((r) => r.id).join('');
      assert.deepEqual([ids({}), ids({ tab: 'unread' }), ids({ tab: 'paid' }), ids({ tab: 'awaiting_payment' }), ids({ query: ' AC serv' }), ids({ query: 'BOLU' }), ids({ archived: true })],
        ['cba', 'b', 'a', 'c', 'a', 'b', 'd']);
    },
  },
];
