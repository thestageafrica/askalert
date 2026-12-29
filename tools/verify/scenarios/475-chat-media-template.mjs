import assert from 'node:assert/strict';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'Outside the 24-hour window a photo is announced with the approved template only, and never to somebody who opted out';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const quiet = (c) => c.admin.query("update public.whatsapp_identities set last_inbound_at = now() - interval '3 days' where id = $1", [c.phones.buyer.id]);
async function deliver(c) {
  const before = (await c.inbox('buyer')).length;
  const { row } = await c.fromPhone('vendor', FILES.jpg());
  await c.check(row.id);
  return (await c.inbox('buyer')).slice(before);
}

export const tests = [
  {
    name: 'not approved yet: nothing goes on WhatsApp, and the photo is in the app',
    async run(c) {
      await quiet(c);
      assert.deepEqual(await deliver(c), []);
      const { row } = { row: (await c.rows()).at(-1) };
      assert.equal(await c.canOpen('buyer', row.storage_path), true);
    },
  },
  {
    name: 'approved: one template with the name, the kind and the link',
    async run(c) {
      await c.admin.query("update public.whatsapp_templates set status = 'approved' where name = 'askalert_chat_media'");
      // Approved in our list is not enough: Meta itself must have it live and approved.
      assert.deepEqual(await deliver(c), []);
      await c.admin.query("insert into public.whatsapp_live_templates (name, language, category, status) values ('askalert_chat_media', 'en', 'UTILITY', 'approved') on conflict do nothing");
      const [only, ...rest] = await deliver(c);
      assert.equal(rest.length, 0);
      assert.deepEqual([only.payload.kind, only.payload.templateName], ['template', 'askalert_chat_media']);
      assert.deepEqual(Object.keys(only.payload.templateValues).sort(), ['chat_url', 'kind', 'name']);
      assert.equal(only.payload.templateValues.kind, 'photo');
      assert.match(only.payload.templateValues.chat_url, /^https:\/\/www\.askalert\.com\/app\/chat\/open\/\?id=/);
      await c.admin.query('update public.whatsapp_identities set opted_out_at = now() where id = $1', [c.phones.buyer.id]);
      assert.deepEqual(await deliver(c), []);
    },
  },
];
