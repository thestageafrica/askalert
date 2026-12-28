import assert from 'node:assert/strict';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'A photo with no chat open: AskAlert asks which chat, and keeps the photo until the answer';

export async function setup(ctx) {
  const c = await mediaChat(ctx);
  // The same vendor has a second chat.
  const other = (await ctx.admin.query(
    `insert into public.requests (buyer_user_id, category_slug, area_slug, need_payload, status, request_source, request_ref)
     values ($1, 'plumbing', 'lekki', '{"typeSlug":"repair","items":[{"serviceSlug":"leak-repair"}],"summary":"Second job","involvement":"relay"}'::jsonb, 'active', 'web', $2) returning id`,
    [c.user.buyer.userId, `ASK-${Date.now().toString(36).toUpperCase()}`])).rows[0].id;
  const second = await c.one(c.user.buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [other, c.vendor.profileId]);
  for (const id of [c.conversationId, second.conversation_id]) {
    for (const side of ['buyer', 'vendor']) await c.one(c.user[side], "select public.conversation_send($1, 'Hello', 'in_app', null) as r", [id]);
  }
  return c;
}
export const teardown = (c) => c.close();

export const tests = [
  {
    name: 'two chats: nothing is downloaded until one is picked; then the photo goes there, once',
    async run(c) {
      const { row, text, replies } = await c.fromPhone('vendor', FILES.jpg(), { open: false, caption: 'Call 0803 123 4567' });
      assert.equal(row, null);
      assert.ok(replies.some((r) => (r.payload.buttons ?? []).some((b) => b.id === `relay:pick:${c.conversationId}`)), text);
      assert.equal(c.downloads(), 0);
      const kept = (await c.admin.query('select * from public.whatsapp_identities where id = $1', [c.phones.vendor.id])).rows[0];
      assert.doesNotMatch(JSON.stringify(kept.pending_action ?? {}), /0803/, 'the caption is kept without the number');
      const picked = await c.phones.vendor.tap(`relay:pick:${c.conversationId}`, 'Chat');
      assert.match(picked.text, /^We received your photo\./m);
      assert.equal((await c.rows()).length, 1);
      await c.phones.vendor.tap(`relay:pick:${c.conversationId}`, 'Chat');
      assert.equal((await c.rows()).length, 1);
    },
  },
];
