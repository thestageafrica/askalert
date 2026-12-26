import assert from 'node:assert/strict';
import { asUser } from '../p24x-fixtures.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';
import { ownMessageWasHidden } from '../../../apps/web/src/lib/app/hidden-message.ts';

export const title = '"My message was wrongly hidden" is offered only on your own hidden or held message';

// What each person's screen is given, and where the action appears on it.
async function offered(as, who, conversationId, selfFrom) {
  const rows = (await asUser(as, who.userId ?? who, 'select public.conversation_get_messages($1) as r', [conversationId])).rows[0].r;
  return rows.filter((m) => ownMessageWasHidden({ from: m.sender_role, filtered: m.filtered, notice: m.notice }, selfFrom)).map((m) => m.id);
}

export const tests = [
  {
    name: 'a hidden or held message of your own offers it; ordinary and other people\'s messages do not',
    async run({ admin, as }) {
      const c = await makeChat({ admin, as }, { involvement: 'relay' });
      const plain = await send(as, c.buyer, c.conversationId, 'I will be home after three');
      const hidden = await send(as, c.buyer, c.conversationId, 'My number is 0803 123 4567');
      assert.deepEqual(await offered(as, c.buyer, c.conversationId, 'buyer'), [hidden.message_id]);
      assert.deepEqual(await offered(as, c.vendor, c.conversationId, 'vendor'), []);
      assert.ok(plain.message_id);

      await admin.query("update public.app_settings set value = jsonb_build_object('mode', 'enforce') where key = 'moderator.mode'");
      try {
        const held = await send(as, c.vendor, c.conversationId, 'Please bring the old receipt with you');
        assert.deepEqual(await offered(as, c.vendor, c.conversationId, 'vendor'), [held.message_id], 'being checked');
        assert.deepEqual(await offered(as, c.buyer, c.conversationId, 'buyer'), [hidden.message_id]);
      } finally {
        await admin.query("update public.app_settings set value = jsonb_build_object('mode', 'off') where key = 'moderator.mode'");
      }
    },
  },
];
