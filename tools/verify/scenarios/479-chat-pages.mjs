import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addOlder, mergeNewest, onNewMessages } from '../../../apps/web/src/lib/chat/chat-flow.ts';
import { mediaChat } from '../chat-media-fixtures.mjs';
import { send } from '../p23x-fixtures.mjs';

export const title = 'Chat pages: older messages load in pages with the same rules, only for people in the chat; migration 415 rolls back';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const page = (c, who, before = null, limit = 3) => c.one(who, 'select public.conversation_get_page($1, $2, $3) as r', [c.conversationId, before, limit]);

export const tests = [
  {
    name: 'pages join up into the whole chat, with no message twice or missing',
    async run(c) {
      for (let n = 1; n <= 8; n += 1) await send(c.as, n % 2 ? c.buyer : c.vendor, c.conversationId, `Message number ${'abcdefgh'[n - 1]}`);
      const whole = await c.one(c.user.buyer, 'select public.conversation_get_messages($1) as r', [c.conversationId]);
      let next = await page(c, c.user.buyer);
      let loaded = mergeNewest([], next.messages).messages;
      let turns = 0;
      while (next.more) {
        next = await page(c, c.user.buyer, loaded[0].seq);
        loaded = addOlder(loaded, next.messages);
        assert.ok((turns += 1) < 20);
      }
      // The reasons a message was flagged stay on the server.
      assert.deepEqual(loaded, whole.map(({ flags: _flags, ...rest }) => rest));
      assert.ok(turns >= 2);
      // A new message later joins what is loaded.
      await send(c.as, c.vendor, c.conversationId, 'One more');
      assert.equal(mergeNewest(loaded, (await page(c, c.user.buyer)).messages).messages.length, whole.length + 1);
    },
  },
  {
    name: 'the screen follows only a reader who is at the bottom',
    async run() {
      const move = (input) => onNewMessages({ firstLoad: false, atBottom: false, lastIsMine: false, ...input });
      assert.deepEqual([move({ firstLoad: true }), move({ atBottom: true }), move({ lastIsMine: true }), move({})], ['jump', 'follow', 'follow', 'pill']);
    },
  },
  {
    name: 'someone outside the chat gets nothing, and signed-out visitors cannot call it',
    async run(c) {
      await assert.rejects(() => page(c, { userId: '00000000-0000-4000-8000-000000000009' }), /not_authorised/);
      const { rows } = await c.admin.query(
        `select p.proname as name, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as app
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('conversation_get_page', 'conversation_list_mark', 'conversation_state_chip') order by 1`);
      assert.deepEqual(rows, [{ name: 'conversation_get_page', anon: false, app: true }, { name: 'conversation_list_mark', anon: false, app: true }, { name: 'conversation_state_chip', anon: false, app: false }]);
    },
  },
  {
    name: 'migration 415 comes off and goes on again',
    async run(c) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000415_chat_list_and_pages${end}.sql`, import.meta.url), 'utf8');
      await c.admin.query(file('rollbacks', '.down'));
      const row = (await c.one(c.user.buyer, "select public.hub_list_conversations('buyer') as r", [])).find((r) => r.id === c.conversationId);
      assert.equal('state_chip' in row, false);
      assert.equal('text' in (await c.one(c.user.buyer, "select public.my_chat_media_cost('buyer') as r", [])), false);
      await c.admin.query(file('migrations', ''));
      assert.ok((await page(c, c.user.buyer)).messages.length > 0);
    },
  },
];
