import assert from 'node:assert/strict';
import { mediaCostLine, sendBlocked } from '../../../apps/web/src/lib/chat/chat-flow.ts';
import { mediaChat, setting } from '../chat-media-fixtures.mjs';
import { send } from '../p23x-fixtures.mjs';

export const title = 'Message box: the cost line follows the setting, and a send over the limit is stopped with the way to fix it';

export async function setup(ctx) {
  const c = await mediaChat(ctx);
  c.before = (await c.admin.query("select key, value_minor as v from public.price_settings where key = 'photo_weight'")).rows;
  return c;
}
export async function teardown(c) {
  for (const { key, v } of c.before) await setting(c, key, v);
  await c.close();
}
const cost = (c) => c.one(c.user.buyer, "select public.my_chat_media_cost('buyer') as r", []);

export const tests = [
  {
    name: 'the line shows the number in the setting and changes with it',
    async run(c) {
      await setting(c, 'photo_weight', 3);
      assert.equal(mediaCostLine(await cost(c), 1), 'This uses 3 of your messages.');
      await setting(c, 'photo_weight', 2);
      assert.equal(mediaCostLine(await cost(c), 2), 'This uses 4 of your messages.');
      assert.equal((await cost(c)).text.units, 1);
    },
  },
  {
    name: 'with the allowance and credit used up the box stops texts and photos, and the server stops them too',
    async run(c) {
      const now = await cost(c);
      assert.equal(sendBlocked({ photo: now, text: now.text }, 0), false);
      await c.admin.query("insert into public.usage_events (user_id, mode, type, units, est_cost_minor) select $1, 'buyer', 'relay_message', 1, 0 from generate_series(1, 5000)", [c.user.buyer.userId]);
      const after = await cost(c);
      assert.deepEqual([sendBlocked({ photo: after, text: after.text }, 0), sendBlocked({ photo: after, text: after.text }, 1)], [true, true]);
      await assert.rejects(() => send(c.as, c.buyer, c.conversationId, 'Hello again'), /plan_limit/);
    },
  },
];
