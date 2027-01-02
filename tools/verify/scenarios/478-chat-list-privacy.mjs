import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mediaChat } from '../chat-media-fixtures.mjs';
import { send } from '../p23x-fixtures.mjs';

export const title = 'Chat list privacy: a vendor never sees the budget, previews hide contact details, search stays on the page';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const list = (c, side) => c.one(c.user[side], 'select public.hub_list_conversations($1) as r', [side]);

export const tests = [
  {
    name: 'nothing about the budget reaches the vendor list',
    async run(c) {
      await c.admin.query(`update public.requests set need_payload = need_payload || '{"ceilingMinor": 7654321, "budgetMax": 7654321}'::jsonb where id = $1`, [c.requestId]);
      const text = JSON.stringify(await list(c, 'vendor'));
      assert.doesNotMatch(text, /7654321|budget|ceiling|need_payload/i);
    },
  },
  {
    name: 'a phone number is hidden in the preview exactly as in the message',
    async run(c) {
      await send(c.as, c.vendor, c.conversationId, 'Meet me at the gate, my line is 08031234567').catch(() => undefined);
      for (const side of ['buyer', 'vendor']) {
        const row = (await list(c, side)).find((r) => r.id === c.conversationId);
        const page = await c.one(c.user[side], 'select public.conversation_get_page($1) as r', [c.conversationId]);
        assert.equal(row.last_body, page.messages.at(-1)?.body ?? null, side);
        if (side === 'buyer') assert.doesNotMatch(JSON.stringify(row), /08031234567/);
      }
    },
  },
  {
    name: 'the search text goes to no address, request or storage; no draft or message is stored',
    async run() {
      const read = (path) => readFileSync(new URL(`../../../apps/web/src/${path}`, import.meta.url), 'utf8');
      const files = ['components/chat/chat-list.tsx', 'components/chat/chat-screen.tsx', 'components/chat/composer.tsx', 'components/chat/message-list.tsx',
        'lib/chat/chat-list.ts', 'lib/chat/chat-flow.ts', 'lib/chat/hub-rows.ts', 'lib/chat/use-live-chat.ts',
        'components/app/chat-view.tsx', 'components/app/chats-list-view.tsx', 'components/vendor/vendor-chat-view.tsx', 'components/vendor/vendor-chat-inbox.tsx'];
      const stores = /localStorage|sessionStorage|indexedDB|history\.(push|replace)State|useRouter|location\.(href|search|hash)|console\./;
      for (const file of files) assert.doesNotMatch(read(file), stores, file);
      // The shared photo viewer puts one mark in the history, so that Back closes the photo. Nothing else.
      const viewer = read('../../../packages/ui/src/image-viewer.tsx');
      const mark = "window.history.pushState({ ...(window.history.state as object | null), photoViewer: true }, '');";
      assert.ok(viewer.includes(mark));
      assert.doesNotMatch(viewer.replace(mark, ''), stores);
      // The list component is handed rows and calls nothing with what was typed.
      assert.doesNotMatch(read('components/chat/chat-list.tsx'), /fetch\(|\.rpc\(|onSearch/);
    },
  },
];
