import assert from 'node:assert/strict';
import { FILES, mediaChat, setting } from '../chat-media-fixtures.mjs';

export const title = 'A file over a limit, or not what it says it is, is refused with the reason, and nothing is kept or charged';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const big = () => { const b = new Uint8Array(5 * 1024 * 1024 + 1); b.set([0xff, 0xd8, 0xff]); return b; };
const refused = [
  ['too large', () => [big(), {}], /^Your photo was not sent: the file is too large\./],
  ['a program named as a photo', () => [FILES.exe(), {}], /^Your photo was not sent: that kind of file cannot be sent here\./],
  ['a voice note over 60 seconds', () => [FILES.ogg(61), { mime: 'audio/ogg' }], /^Your voice note was not sent: it is longer than 60 seconds\./],
];
export const tests = [
  ...refused.map(([name, file, reason]) => ({
    name,
    async run(c) {
      const used = await c.used('vendor');
      const { row, text } = await c.fromPhone('vendor', ...file());
      assert.match(text, reason);
      assert.deepEqual([row, c.files.size, await c.used('vendor')], [null, 0, used]);
    },
  })),
  {
    name: 'the longest voice note and the photos a day are settings, read at once, from the app and from WhatsApp',
    async run(c) {
      await setting(c, 'voice_note_seconds', 5);
      assert.match((await c.fromPhone('vendor', FILES.ogg(6), { mime: 'audio/ogg' })).text, /longer than 5 seconds/);
      await setting(c, 'voice_note_seconds', 60);
      await setting(c, 'chat_photos_per_day', 1);
      try {
        assert.ok((await c.fromPhone('vendor', FILES.jpg())).row);
        assert.match((await c.fromPhone('vendor', FILES.jpg())).text, /number of photos for today/);
        await assert.rejects(() => c.fromApp('vendor'), /photo_day_limit/);
      } finally {
        await setting(c, 'chat_photos_per_day', 30);
      }
    },
  },
];
