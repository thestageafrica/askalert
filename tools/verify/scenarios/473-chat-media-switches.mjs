import assert from 'node:assert/strict';
import { FILES, flag, mediaChat } from '../chat-media-fixtures.mjs';
import { one, staff } from '../p38-fixtures.mjs';

export const title = 'The four chat media switches are off, do nothing while off, and only a super admin turns them on';

export const setup = (ctx) => mediaChat(ctx);
const KEYS = ['chat_media_into_whatsapp', 'chat_image_text_check', 'assist_reads_images', 'assist_reads_voice'];
export const teardown = async (c) => {
  for (const key of KEYS) await flag(c, key, false);
  await c.close();
};

const pictures = async (c, side) => (await c.inbox(side)).filter((m) => m.payload.storagePath);

export const tests = [
  {
    name: 'off from the start, and changed by a super admin only',
    async run(c) {
      const rows = (await c.admin.query('select key, enabled from public.feature_switches where key = any($1)', [KEYS])).rows;
      assert.deepEqual([rows.length, rows.some((r) => r.enabled)], [4, false]);
      const ops = await staff(c, 'admin_operations');
      for (const key of KEYS) await assert.rejects(() => one(c, ops, "select public.admin_set_feature_switch($1, true, 'scenario') as r", [key]), /super_admin_required/);
    },
  },
  {
    name: 'the picture itself goes to WhatsApp only when its switch is on, and only for a sender on a paid plan',
    async run(c) {
      const send = async (chat) => { const { row } = await chat.fromPhone('vendor', FILES.jpg()); await chat.check(row.id, { redrawn: { bytes: FILES.jpg(), mimeType: 'image/jpeg' } }); return row; };
      await send(c);
      assert.equal((await pictures(c, 'buyer')).length, 0);
      await flag(c, 'chat_media_into_whatsapp', true);
      const row = await send(c);
      const sent = await pictures(c, 'buyer');
      assert.equal(sent.length, 1);
      assert.deepEqual([sent[0].payload.storagePath, sent[0].payload.storageBucket, sent[0].payload.safeFilename], [row.storage_path, 'chat-media', 'photo']);
      const free = await mediaChat(c, { vendorPlan: 'plan_vendor_free' });
      try {
        await send(free);
        assert.equal((await pictures(free, 'buyer')).length, 0);
      } finally {
        await free.close();
        await flag(c, 'chat_media_into_whatsapp', false);
      }
    },
  },
  {
    name: 'off, a photo with no QR code passes whatever its text; on, a photo with a number, or one nobody read, waits for staff',
    async run(c) {
      const go = async (text) => { const { row } = await c.fromPhone('vendor', FILES.jpg()); return c.check(row.id, { text }); };
      assert.deepEqual([await go(true), await go(null)], ['clean', 'clean']);
      await flag(c, 'chat_image_text_check', true);
      assert.deepEqual([await go(true), await go(null), await go(false)], ['review', 'review', 'clean']);
      await flag(c, 'chat_image_text_check', false);
    },
  },
];
