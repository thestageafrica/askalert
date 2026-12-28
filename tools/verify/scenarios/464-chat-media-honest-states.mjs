import assert from 'node:assert/strict';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'A sender never reads "Sent" before a photo is stored, and an old support hold never answers in the middle of a chat';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const holdSupport = (c, side, hours) => c.admin.query(
  "update public.threads set human_controlled = true, human_controlled_at = now() - make_interval(hours => $2) where whatsapp_identity_id = $1", [c.phones[side].id, hours]);

export const tests = [
  {
    name: 'when the file cannot be stored the sender is told so, nothing is charged and nothing is left behind',
    async run(c) {
      const used = await c.used('vendor');
      await c.admin.query("create function public.scenario_no_store() returns trigger language plpgsql as $$ begin raise exception 'down'; end $$");
      await c.admin.query('create trigger scenario_no_store before insert on public.chat_attachments for each row execute function public.scenario_no_store()');
      const { row, text } = await c.fromPhone('vendor', FILES.jpg());
      await c.admin.query('drop function public.scenario_no_store() cascade');
      assert.equal(row, null);
      assert.match(text, /^Your photo was not sent: we could not get the file\. Please send it again\./);
      assert.deepEqual([await c.used('vendor'), c.files.size], [used, 0]);
      assert.equal((await c.admin.query("select 1 from storage.objects where bucket_id = 'chat-media' and name like $1", [`${c.conversationId}/%`])).rowCount, 0);
    },
  },
  {
    name: 'Reply, then a photo with no words, while an old support hold is past its time: the photo goes in and the hold says nothing',
    async run(c) {
      await c.phones.vendor.tap(`relay:reply:${c.conversationId}`, 'Reply');
      await holdSupport(c, 'vendor', 30);
      const { row, text } = await c.fromPhone('vendor', FILES.jpg(), { open: false });
      assert.ok(row, text);
      assert.match(text, /^We received your photo\./);
      assert.doesNotMatch(text, /Support chat closed|Send menu/);
    },
  },
  {
    name: 'a file that cannot be sent in a chat is refused in words',
    async run(c) {
      await c.phones.vendor.tap(`relay:reply:${c.conversationId}`, 'Reply');
      const { row, text } = await c.fromPhone('vendor', FILES.jpg(), { type: 'document', mime: 'application/pdf', open: false });
      assert.equal(row, null);
      assert.equal(text, 'Only photos and voice notes can be sent in a chat. That file was not sent.');
    },
  },
  {
    name: 'a photo that fails its checks: the sender reads a plain reason on WhatsApp and in the app; the other side sees nothing to open',
    async run(c) {
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      assert.equal(await c.check(row.id, { safe: false }), 'rejected');
      assert.equal((await c.inbox('vendor')).at(-1).payload.body, 'Your photo was not accepted: the file did not pass the safety check.');
      const mine = (await c.seen('vendor', row.id)).file;
      const theirs = (await c.seen('buyer', row.id)).file;
      assert.deepEqual([mine.status, mine.reason, theirs.path, theirs.reason], ['rejected', 'unsafe_file', null, null]);
    },
  },
  {
    name: 'no answer from the scanner is "being checked", never clean',
    async run(c) {
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      assert.equal(await c.check(row.id, { safe: null }), 'not_scanned');
      assert.equal((await c.seen('buyer', row.id)).file.path, null);
      assert.equal(await c.canOpen('buyer', row.storage_path), false);
    },
  },
];
