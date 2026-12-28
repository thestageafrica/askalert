import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { photoKind, stripJpegMetadata } from '../../../supabase/functions/process-jobs/chat-photo-bytes.ts';
import { createAdmin, signedIn } from '../helpers.mjs';
import { setup as chatSetup } from './141-chat-photos.mjs';

export const title = 'Chat photos: switches, deleting your own, 30-day clearing and server-side file checks';

export const setup = chatSetup;

const call = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));
const one = async (as, who, sql, params) => (await call(as, who, sql, params)).rows[0].r;
const sql = (down) => readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/20261211000353_chat_photo_controls${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');

async function flip({ admin, as }, key, on) {
  const sup = { userId: (await createAdmin(admin, 'admin_super')).userId };
  await one(as, sup, 'select public.admin_set_feature_switch($1, $2, $3) as r', [key, on, 'scenario']);
}

async function sendPhoto({ as, conversationId }, who) {
  const started = await one(as, who, "select public.chat_start_photo($1, 'image/jpeg') as r", [conversationId]);
  await call(as, who, "insert into storage.objects (bucket_id, name) values ('chat-media', $1)", [started.path]);
  await one(as, who, 'select public.chat_submit_photo($1, null) as r', [started.photo_id]);
  return started;
}

const toPurge = async ({ admin }) => (await admin.query('select id from public.service_chat_photos_to_purge(200)')).rows.map((r) => r.id);
const segment = (marker, text) => [0xff, marker, 0, text.length + 2, ...Buffer.from(text)];

export const tests = [
  {
    name: 'each side has its own switch',
    async run(ctx) {
      await flip(ctx, 'chat_photos_buyer', false);
      await assert.rejects(() => sendPhoto(ctx, ctx.buyer), /photos_off/);
      await sendPhoto(ctx, ctx.vendor);
      await assert.rejects(() => call(ctx.as, ctx.stranger, "select public.chat_start_photo($1, 'image/jpeg')", [ctx.conversationId]), /not_authorised/);
      await flip(ctx, 'chat_photos_buyer', true);
      await flip(ctx, 'chat_photos_vendor', false);
      await assert.rejects(() => sendPhoto(ctx, ctx.vendor), /photos_off/);
      await sendPhoto(ctx, ctx.buyer);
      await flip(ctx, 'chat_photos_vendor', true);
    },
  },
  {
    name: 'only the sender deletes a photo; it leaves the chat at once and storage after',
    async run(ctx) {
      const { as, admin, buyer, vendor, conversationId } = ctx;
      const photo = await sendPhoto(ctx, buyer);
      await assert.rejects(() => call(as, vendor, 'select public.chat_delete_photo($1)', [photo.photo_id]), /not_authorised/);
      await call(as, buyer, 'select public.chat_delete_photo($1)', [photo.photo_id]);
      const messages = await one(as, buyer, 'select public.conversation_get_messages($1) as r', [conversationId]);
      assert.ok(!JSON.stringify(messages).includes(photo.path));
      assert.ok((await toPurge(ctx)).includes(photo.photo_id));
      await admin.query('select public.service_mark_chat_photos_purged($1)', [[photo.photo_id]]);
      assert.ok(!(await toPurge(ctx)).includes(photo.photo_id));
      await assert.rejects(() => call(as, buyer, 'select public.service_chat_photos_to_purge()'), /permission denied/);
    },
  },
  {
    name: 'old photos are cleared only with the switch on, and never while a claim is open',
    async run(ctx) {
      const { as, admin, buyer, conversationId } = ctx;
      const photo = await sendPhoto(ctx, buyer);
      await admin.query("update public.chat_attachments set created_at = now() - interval '31 days' where id = $1", [photo.photo_id]);
      assert.ok(!(await toPurge(ctx)).includes(photo.photo_id));
      await flip(ctx, 'chat_photo_retention', true);
      await admin.query(
        `insert into public.claims (request_id, buyer_user_id, summary)
         select request_id, $2, 'The leak came back after the repair' from public.conversations where id = $1`, [conversationId, buyer.userId]);
      assert.ok(!(await toPurge(ctx)).includes(photo.photo_id));
      await assert.rejects(() => call(as, buyer, 'select public.chat_delete_photo($1)', [photo.photo_id]), /photo_claim_open/);
      await admin.query("update public.claims set status = 'resolved'");
      assert.ok((await toPurge(ctx)).includes(photo.photo_id));
      await flip(ctx, 'chat_photo_retention', false);
    },
  },
  {
    name: 'the server knows a real picture by its bytes and takes location data out of a JPEG',
    async run() {
      const scan = [0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9];
      const withExif = new Uint8Array([0xff, 0xd8, ...segment(0xe0, 'JFIF'), ...segment(0xe1, 'Exif GPS 6.45N'), ...scan]);
      assert.equal(photoKind(withExif), 'jpeg');
      assert.equal(photoKind(new TextEncoder().encode('MZ not a picture')), null);
      const clean = stripJpegMetadata(withExif);
      assert.deepEqual([...clean], [0xff, 0xd8, ...segment(0xe0, 'JFIF'), ...scan]);
      assert.equal(stripJpegMetadata(clean), clean);
      assert.equal(stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])), null);
    },
  },
  {
    name: 'the migration rolls back without bringing deleted photos back, and goes on again',
    async run(ctx) {
      // A photo counts as several messages: the ones sent above have used most of the free allowance.
      await ctx.admin.query('delete from public.usage_events where user_id = $1', [ctx.buyer.userId]);
      const photo = await sendPhoto(ctx, ctx.buyer);
      await call(ctx.as, ctx.buyer, 'select public.chat_delete_photo($1)', [photo.photo_id]);
      await ctx.admin.query(sql(true));
      assert.equal((await ctx.admin.query('select 1 from public.chat_attachments where id = $1', [photo.photo_id])).rowCount, 0);
      await sendPhoto(ctx, ctx.buyer);
      await ctx.admin.query(sql(false));
      await sendPhoto(ctx, ctx.buyer);
    },
  },
];
