import assert from 'node:assert/strict';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'Captions and transcripts are masked, and no notice, table row or log carries a file name, the words, the budget or the commission';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const CAPTION = 'The pump. Call me on 0803 123 4567 or ada@example.com';
/** A random record ID can hold the same digits as a phone number. */
const noIds = (text) => text.replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, '');

export const tests = [
  {
    name: 'a caption with a number, from the app and from WhatsApp',
    async run(c) {
      const phone = await c.fromPhone('vendor', FILES.jpg(), { caption: CAPTION });
      const app = await c.fromApp('vendor', { caption: CAPTION });
      assert.match(phone.text, /We hid contact details in the caption\./);
      for (const { row } of [phone, app]) {
        await c.check(row.id);
        const { body } = await c.seen('buyer', row.id);
        assert.match(body, /The pump/);
        assert.doesNotMatch(body, /0803|4567|ada@/);
      }
      const all = JSON.stringify(await c.inbox('buyer'));
      assert.match(all, /The pump/);
      assert.doesNotMatch(noIds(all), /0803|4567|ada@/);
    },
  },
  {
    name: 'notices, rows and logs',
    async run(c) {
      const voice = await c.fromPhone('vendor', FILES.ogg(3), { mime: 'audio/ogg' });
      await c.check(voice.row.id, { heard: 'zebra crossing tomorrow' });
      const notices = JSON.stringify([await c.inbox('buyer'), await c.inbox('vendor')]);
      // The budget is 90,000 naira and never leaves the buyer; nor does the commission.
      assert.doesNotMatch(notices, /90,?000|9000000|commission|budget|ceiling/i);
      assert.doesNotMatch(notices, /escrow|\bheld\b|\bhold\b|protected|safekeeping|paystack/i);
      const rows = JSON.stringify(await c.rows());
      assert.doesNotMatch(noIds(rows), /pump|zebra|0803|ada@/i, 'the file rows have no words in them');
      const logs = JSON.stringify([c.phones.buyer.logs, c.phones.vendor.logs]);
      assert.doesNotMatch(logs, /pump|zebra|0803|ada@|\.jpg|\.ogg/i);
      const audit = JSON.stringify((await c.admin.query("select payload from public.audit_log where table_name = 'chat_attachments'")).rows);
      assert.doesNotMatch(audit, /pump|zebra|\.jpg|\.ogg/i);
    },
  },
];
