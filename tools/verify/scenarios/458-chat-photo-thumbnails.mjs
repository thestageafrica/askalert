import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanThumb, jpegSize } from '../../../supabase/functions/process-jobs/chat-photo-bytes.ts';
import { signedIn } from '../helpers.mjs';
import { setup as chatSetup } from './141-chat-photos.mjs';

export const title = 'Chat photo thumbnails: checked, scanned, shown and removed with their photo; older photos keep working';

export const setup = chatSetup;
const photoRule = (admin) => admin.query("update public.price_settings set value_minor = case key when 'photos_before_payment' then 2 else 0 end where key in ('photos_before_payment', 'photo_sample_percent')");

const call = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));
const one = async (as, who, sql, params) => (await call(as, who, sql, params)).rows[0].r;
// The chat media migrations build on this one, so they come off first and go on again last.
const CHAIN = ['398_chat_photo_thumbnails', '404_chat_media_store', '405_chat_media_whatsapp', '406_request_photos_checked', '407_photos_before_payment',
  '434_whatsapp_quiet_hold_and_undelivered', '435_whatsapp_links_and_promises', '436_chat_block_and_report',
  '442_vendor_portfolio', '443_vendor_cards', '446_request_flow', '508_photo_relay_whatsapp'];
// The settings of 444 and later ones use a unit that 407 brought, so they stand aside while 407 is off, as they do when 444 itself comes off first.
// The triggers of 504 on these tables step aside in the same way.
let waiting = [];
const apply = async (admin, down) => {
  if (down) {
    waiting = (await admin.query("select tgname, tgrelid::regclass::text as rel, pg_get_triggerdef(oid) as def from pg_trigger where tgname like 'media_waiting_%'")).rows;
    for (const t of waiting) await admin.query(`drop trigger ${t.tgname} on ${t.rel}`);
  }
  if (down) await admin.query("create temp table staged_aside as select * from public.price_settings where grp = 'staged' or unit in ('choice', 'months'); delete from public.price_settings where grp = 'staged' or unit in ('choice', 'months')");
  for (const name of down ? [...CHAIN].reverse() : CHAIN) {
    await admin.query(readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/20261211000${name}${down ? '.down' : ''}.sql`, import.meta.url), 'utf8'));
  }
  // Migration 544 allows months too.
  if (!down) await admin.query("alter table public.price_settings drop constraint price_settings_unit_check, add constraint price_settings_unit_check check (unit in ('naira', 'count', 'percent', 'mb', 'kb', 'seconds', 'minutes', 'hours', 'days', 'months', 'choice'))");
  if (!down) await admin.query('insert into public.price_settings select * from staged_aside on conflict (key) do nothing; drop table staged_aside');
  if (!down) for (const t of waiting) await admin.query(t.def);
  if (!down) await photoRule(admin);
};
const SMALL = { mimetype: 'image/jpeg', size: 20000 };
const put = async ({ as, admin }, who, path, meta) => {
  await call(as, who, "insert into storage.objects (bucket_id, name) values ('chat-media', $1)", [path]);
  // Storage writes these after the upload.
  if (meta) await admin.query("update storage.objects set metadata = $2::jsonb where bucket_id = 'chat-media' and name = $1", [path, JSON.stringify(meta)]);
};
/** Sends a photo with a small picture described by `meta`; null sends none. The hourly limit and the photo allowance are not what is tested here. */
async function send(ctx, who, meta = SMALL) {
  await ctx.admin.query("update public.chat_attachments set created_at = created_at - interval '2 hours'");
  await ctx.admin.query('delete from public.usage_events where user_id = $1', [who.userId]);
  const slot = await one(ctx.as, who, "select public.chat_start_photo($1, 'image/png') as r", [ctx.conversationId]);
  await put(ctx, who, slot.path);
  if (meta) await put(ctx, who, slot.thumb_path, meta);
  const sent = await one(ctx.as, who, 'select public.chat_submit_photo($1, null) as r', [slot.photo_id]);
  return { ...slot, message: sent.message_id };
}
const row = async (ctx, p) => (await ctx.admin.query('select * from public.chat_attachments where id = $1', [p.photo_id])).rows[0];
const scanning = (ctx, p) => ctx.admin.query("update public.chat_attachments set status = 'scanning', thumb_status = 'scanning' where id = $1", [p.photo_id]);
const scanned = async (ctx, p, thumb, photo) => {
  await ctx.admin.query('select public.record_chat_thumb_scan($1, $2)', [p.photo_id, thumb]);
  await ctx.admin.query('select public.record_chat_photo_scan($1, $2)', [p.photo_id, photo]);
};
const shown = async ({ as, conversationId }, who, p) =>
  (await one(as, who, 'select public.conversation_get_messages($1) as r', [conversationId])).find((m) => m.id === p.message).photos[0];
const opens = async ({ as }, who, path) =>
  (await call(as, who, "select 1 from storage.objects where bucket_id = 'chat-media' and name = $1", [path])).rowCount === 1;
const jpeg = (width, height, extra = []) => new Uint8Array([0xff, 0xd8, ...extra,
  0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 2, 9, 0xff, 0xd9]);

export const tests = [
  {
    name: 'the small picture goes only into its own slot, before the photo is sent, by the sender',
    async run(ctx) {
      const { as, buyer, vendor, conversationId } = ctx;
      const slot = await one(as, buyer, "select public.chat_start_photo($1, 'image/jpeg') as r", [conversationId]);
      assert.equal(slot.thumb_path, `${conversationId}/${slot.photo_id}_small.jpg`);
      await assert.rejects(() => put(ctx, vendor, slot.thumb_path), /row-level security|permission denied/);
      await assert.rejects(() => put(ctx, buyer, `${conversationId}/${slot.photo_id}_other.jpg`), /row-level security|permission denied/);
      const p = await send(ctx, buyer, null);
      await assert.rejects(() => put(ctx, buyer, p.thumb_path, SMALL), /row-level security|permission denied/);
    },
  },
  {
    name: 'the sender sees it while it is checked, the other side only once both are clean, a stranger never',
    async run(ctx) {
      const { buyer, vendor, stranger } = ctx;
      const p = await send(ctx, buyer);
      assert.ok(['scanning', 'not_scanned'].includes((await row(ctx, p)).thumb_status));
      await scanning(ctx, p);
      assert.deepEqual([(await shown(ctx, buyer, p)).thumb, (await shown(ctx, vendor, p)).thumb], [p.thumb_path, null]);
      assert.deepEqual([await opens(ctx, buyer, p.thumb_path), await opens(ctx, vendor, p.thumb_path)], [true, false]);
      await ctx.admin.query("select public.record_chat_thumb_scan($1, 'clean')", [p.photo_id]);
      assert.equal(await opens(ctx, vendor, p.thumb_path), false, 'the photo itself is still being checked');
      await ctx.admin.query("select public.record_chat_photo_scan($1, 'clean')", [p.photo_id]);
      assert.deepEqual([(await shown(ctx, vendor, p)).thumb, await opens(ctx, vendor, p.thumb_path), await opens(ctx, stranger, p.thumb_path)], [p.thumb_path, true, false]);
    },
  },
  {
    name: 'a wrong type or size is refused and the photo is shown instead; a refused photo takes its small picture with it',
    async run(ctx) {
      const { buyer, vendor } = ctx;
      for (const meta of [{ mimetype: 'image/png', size: 100 }, { mimetype: 'image/jpeg', size: 153601 }, { mimetype: 'image/jpeg', size: 0 }, {}]) {
        const p = await send(ctx, buyer, meta);
        assert.equal((await row(ctx, p)).thumb_status, 'refused', JSON.stringify(meta));
        await ctx.admin.query("update public.chat_attachments set status = 'clean' where id = $1", [p.photo_id]);
        const view = await shown(ctx, vendor, p);
        assert.deepEqual([view.path, view.thumb, await opens(ctx, buyer, p.thumb_path)], [p.path, null, false]);
      }
      const bad = await send(ctx, buyer);
      await scanning(ctx, bad);
      await scanned(ctx, bad, 'clean', 'rejected');
      assert.deepEqual([await opens(ctx, buyer, bad.thumb_path), await opens(ctx, vendor, bad.thumb_path), (await shown(ctx, buyer, bad)).thumb], [false, false, null]);
    },
  },
  {
    name: 'the server reads the bytes: a small JPEG only, with location data taken out',
    async run() {
      assert.deepEqual(jpegSize(jpeg(400, 300)), { width: 400, height: 300 });
      const plain = jpeg(400, 300);
      assert.equal(cleanThumb(plain), plain);
      const gps = [0xff, 0xe1, 0, 6, 71, 80, 83, 33];
      assert.deepEqual([...cleanThumb(jpeg(300, 400, gps))], [...jpeg(300, 400)]);
      for (const bytes of [jpeg(401, 10), jpeg(10, 401), jpeg(0, 10), new Uint8Array([0x89, 0x50, 0x4e, 0x47]), new Uint8Array(153601)]) assert.equal(cleanThumb(bytes), null);
    },
  },
  {
    name: 'deleting a photo and 30-day clearing take both files; a photo without a small picture works as before',
    async run(ctx) {
      const { as, admin, buyer, vendor } = ctx;
      const purge = async () => (await admin.query('select id, storage_path from public.service_chat_photos_to_purge(200)')).rows;
      const p = await send(ctx, buyer);
      await admin.query("update public.chat_attachments set status = 'clean', thumb_status = 'clean' where id = $1", [p.photo_id]);
      await call(as, buyer, 'select public.chat_delete_photo($1)', [p.photo_id]);
      assert.deepEqual([await opens(ctx, vendor, p.path), await opens(ctx, vendor, p.thumb_path)], [false, false]);
      assert.deepEqual((await purge()).filter((r) => r.id === p.photo_id).map((r) => r.storage_path).sort(), [p.path, p.thumb_path].sort());
      // The limit counts photos, so the two files of one photo are never split between runs.
      assert.equal((await admin.query('select id from public.service_chat_photos_to_purge(1)')).rowCount, 2);
      await admin.query('select public.service_mark_chat_photos_purged($1)', [[p.photo_id]]);
      assert.equal((await purge()).some((r) => r.id === p.photo_id), false);

      const old = await send(ctx, buyer, null);
      await admin.query("update public.chat_attachments set status = 'clean', thumb_path = null where id = $1", [old.photo_id]);
      const view = await shown(ctx, vendor, old);
      assert.deepEqual([view.path, view.thumb, await opens(ctx, vendor, old.path)], [old.path, null, true]);
      const aged = await send(ctx, buyer);
      await admin.query("update public.feature_switches set enabled = true where key = 'chat_photo_retention'");
      await admin.query("update public.chat_attachments set created_at = now() - interval '31 days' where id = any ($1)", [[old.photo_id, aged.photo_id]]);
      const due = await purge();
      assert.deepEqual([old, aged].map((x) => due.filter((r) => r.id === x.photo_id).length), [1, 2]);
      await admin.query("update public.feature_switches set enabled = false where key = 'chat_photo_retention'");
    },
  },
  {
    name: 'nobody signed in may record a check or ask about visibility, and the migration rolls back and goes on again',
    async run(ctx) {
      const { as, admin, buyer, vendor } = ctx;
      const p = await send(ctx, buyer);
      for (const who of [buyer, vendor]) await assert.rejects(() => call(as, who, "select public.record_chat_thumb_scan($1, 'clean')", [p.photo_id]), /permission denied/);
      await assert.rejects(() => admin.query("select public.record_chat_thumb_scan($1, 'fine')", [p.photo_id]), /invalid_status/);
      await apply(admin, true);
      const slot = await one(as, buyer, "select public.chat_start_photo($1, 'image/jpeg') as r", [ctx.conversationId]);
      assert.equal('thumb_path' in slot, false);
      await admin.query("update public.chat_attachments set status = 'clean' where id = $1", [p.photo_id]);
      assert.deepEqual([await opens(ctx, vendor, p.path), await opens(ctx, vendor, p.thumb_path)], [true, false]);
      await apply(admin, false);
      assert.equal((await shown(ctx, vendor, p)).path, p.path);
      assert.ok((await send(ctx, buyer)).thumb_path);
    },
  },
];
