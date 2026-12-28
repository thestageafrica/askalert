import assert from 'node:assert/strict';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'A voice note from a paid plan: the words go across before payment, the recording plays after it';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

export const tests = [
  {
    name: 'before payment: the transcript reaches the app and WhatsApp with numbers masked; the other side cannot play it; after payment they can',
    async run(c) {
      const { row, text } = await c.fromPhone('vendor', FILES.ogg(12), { mime: 'audio/ogg' });
      assert.match(text, /^We received your voice note\. It is being checked.*This uses 5 of your messages\./);
      assert.deepEqual([row.kind, row.duration_seconds], ['voice', 12]);
      assert.equal(await c.check(row.id, { heard: 'I can come on Friday. Call me on 0803 123 4567' }), 'clean');
      const seen = await c.seen('buyer', row.id);
      assert.match(seen.body, /^Voice note, transcript: I can come on Friday\./);
      const relayed = (await c.inbox('buyer')).at(-1).payload.body;
      assert.match(relayed, /Voice note, transcript: I can come on Friday\./);
      for (const words of [seen.body, relayed]) assert.doesNotMatch(words, /0803|4567/);
      assert.deepEqual([seen.file.path, seen.file.seconds, await c.canOpen('buyer', row.storage_path)], [null, 12, false]);
      assert.equal((await c.inbox('vendor')).at(-1).payload.body, 'Your voice note was delivered in writing. They can play it after payment.');
      await c.pay();
      const after = await c.seen('buyer', row.id);
      assert.deepEqual([after.file.path, after.file.mime, await c.canOpen('buyer', row.storage_path)], [row.storage_path, 'audio/ogg', true]);
      assert.match(after.body, /transcript/);
    },
  },
  {
    name: 'after payment a note with no transcript still goes across, to be played',
    async run(c) {
      const { row } = await c.fromPhone('buyer', FILES.ogg(4), { mime: 'audio/ogg' });
      assert.equal(await c.check(row.id, { heard: null }), 'clean');
      assert.match((await c.inbox('vendor')).at(-1).payload.body, /sent a voice note\. Open the chat to hear it\./);
    },
  },
  {
    name: 'before payment, no transcript: it waits for staff, who write down what was said; the sender is not told it was sent',
    async run(ctx) {
      const c = await mediaChat(ctx);
      try {
        const { row } = await c.fromPhone('vendor', FILES.ogg(4), { mime: 'audio/ogg' });
        const told = (await c.inbox('vendor')).length;
        const heardBy = (await c.inbox('buyer')).length;
        assert.equal(await c.check(row.id, { heard: null }), 'review');
        assert.deepEqual([(await c.inbox('vendor')).length, (await c.inbox('buyer')).length], [told, heardBy]);
        const { staff, one } = await import('../p38-fixtures.mjs');
        const support = await staff(c, 'admin_support');
        await assert.rejects(() => one(c, support, "select public.admin_media_decide($1, 'approve') as r", [row.id]), /transcript_required/);
        await one(c, support, "select public.admin_media_decide($1, 'approve', null, 'I will bring the parts. My line is 0803 123 4567') as r", [row.id]);
        const seen = await c.seen('buyer', row.id);
        assert.match(seen.body, /transcript: I will bring the parts\./);
        assert.doesNotMatch(seen.body, /0803/);
        assert.equal(seen.file.path, null);
      } finally {
        await c.close();
      }
    },
  },
];
