import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Chat photos: upload, send, virus-check gate, who can open what';

const call = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));
const one = async (as, who, sql, params) => (await call(as, who, sql, params)).rows[0].r;

export async function setup(ctx) {
  const { admin, as } = ctx;
  // A clean photo goes straight on here. Scenario 497 covers "Photos before payment", which starts at every photo.
  await admin.query("update public.price_settings set value_minor = case key when 'photos_before_payment' then 2 else 0 end where key in ('photos_before_payment', 'photo_sample_percent')");
  const ops = await createAdmin(admin, 'admin_operations');
  const buyerId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [buyerId, `${buyerId}@buyer.test`]);
  const strangerId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [strangerId, `${strangerId}@plain.test`]);
  const vendor = await createVendor(admin, as, { status: 'approved' });
  const { rows } = await admin.query(
    `insert into public.requests (buyer_user_id, category_slug, area_slug, need_payload, status, request_source, request_ref)
     values ($1, 'plumbing', 'lekki', '{"typeSlug":"repair","items":[{"serviceSlug":"leak-repair"}],"summary":"Fix a leak"}'::jsonb, 'active', 'web', $2)
     returning id`,
    // Other scenarios use this setup too, on the same database.
    [buyerId, `ASK-${randomUUID().slice(0, 8).toUpperCase()}`],
  );
  const buyer = { userId: buyerId };
  const ensured = await one(as, buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [rows[0].id, vendor.profileId]);
  return { admin, ops, buyer, vendor, stranger: { userId: strangerId }, conversationId: ensured.conversation_id };
}

const upload = (as, who, path) =>
  call(as, who, "insert into storage.objects (bucket_id, name) values ('chat-media', $1)", [path]);

async function sendPhoto(as, who, conversationId, caption = null) {
  const started = await one(as, who, "select public.chat_start_photo($1, 'image/jpeg') as r", [conversationId]);
  await upload(as, who, started.path);
  const sent = await one(as, who, 'select public.chat_submit_photo($1, $2) as r', [started.photo_id, caption]);
  return { ...started, sent };
}

/** Opening a chat on the record lets staff see its small copies (migration 299); a full photo needs its own reason (404). */
const staffOpens = async (ctx) => call(ctx.as, ctx.ops, 'select public.admin_request_chat((select request_id from public.conversations where id = $1))', [ctx.conversationId]);
const staffOriginal = async (ctx, id) => call(ctx.as, ctx.ops, "select public.admin_open_media_original($1, 'checking a complaint')", [id]);

export const tests = [
  {
    name: 'only a person in the chat can ask to send a photo, and only a real image type',
    async run({ as, stranger, buyer, conversationId }) {
      await assert.rejects(call(as, stranger, "select public.chat_start_photo($1, 'image/jpeg')", [conversationId]), /not_authorised/);
      await assert.rejects(call(as, buyer, "select public.chat_start_photo($1, 'application/pdf')", [conversationId]), /photo_type/);
    },
  },
  {
    name: 'a photo cannot be sent before the file is uploaded, and the file goes only into the slot that was given',
    async run({ as, buyer, vendor, conversationId }) {
      const started = await one(as, buyer, "select public.chat_start_photo($1, 'image/png') as r", [conversationId]);
      await assert.rejects(call(as, buyer, 'select public.chat_submit_photo($1)', [started.photo_id]), /photo_missing_file/);
      await assert.rejects(upload(as, vendor, started.path), /row-level security|permission denied/);
      await assert.rejects(upload(as, buyer, `${conversationId}/not-a-slot.png`), /row-level security|permission denied/);
      await upload(as, buyer, started.path);
      const sent = await one(as, buyer, 'select public.chat_submit_photo($1, null) as r', [started.photo_id]);
      assert.equal(sent.ok, true);
    },
  },
  {
    name: 'the sender sees their photo while it is checked; the other side sees only that it is being checked',
    async run({ admin, as, buyer, vendor, conversationId }) {
      const { photo_id, path, sent } = await sendPhoto(as, buyer, conversationId, 'The leak under the sink');
      assert.ok(sent.message_id);
      const state = await admin.query('select status, message_id from public.chat_attachments where id = $1', [photo_id]);
      assert.ok(['scanning', 'not_scanned'].includes(state.rows[0].status));
      await admin.query("update public.chat_attachments set status = 'scanning' where id = $1", [photo_id]);

      const mine = await one(as, buyer, 'select public.conversation_get_messages($1) as r', [conversationId]);
      const mineMsg = mine.find((m) => m.id === sent.message_id);
      assert.equal(mineMsg.photos[0].path, path, 'the sender can open it');

      const theirs = await one(as, vendor, 'select public.conversation_get_messages($1) as r', [conversationId]);
      const theirMsg = theirs.find((m) => m.id === sent.message_id);
      assert.equal(theirMsg.photos[0].status, 'scanning');
      assert.equal(theirMsg.photos[0].path, null, 'the other side gets no way to open it yet');
      const seen = await call(as, vendor, "select name from storage.objects where bucket_id = 'chat-media' and name = $1", [path]);
      assert.equal(seen.rows.length, 0);
    },
  },
  {
    name: 'once the check says clean the other side can open it; a stranger never can; a refused photo is shown to nobody',
    async run(ctx) {
      const { admin, as, buyer, vendor, stranger, ops, conversationId } = ctx;
      const clean = await sendPhoto(as, buyer, conversationId);
      await admin.query("update public.chat_attachments set status = 'scanning' where id = $1", [clean.photo_id]);
      await admin.query("select public.record_chat_photo_scan($1, 'clean')", [clean.photo_id]);
      const seen = await call(as, vendor, "select name from storage.objects where bucket_id = 'chat-media' and name = $1", [clean.path]);
      assert.equal(seen.rows.length, 1);
      const theirs = await one(as, vendor, 'select public.conversation_get_messages($1) as r', [conversationId]);
      assert.equal(theirs.find((m) => m.id === clean.sent.message_id).photos[0].path, clean.path);
      const staff = () => call(as, ops, "select name from storage.objects where bucket_id = 'chat-media' and name = $1", [clean.path]);
      assert.equal((await staff()).rows.length, 0, 'not before staff open the chat on the record');
      await staffOpens(ctx);
      assert.equal((await staff()).rows.length, 0, 'the full photo needs its own reason');
      await staffOriginal(ctx, clean.photo_id);
      assert.equal((await staff()).rows.length, 1, 'staff can open a clean photo');
      const outsider = await call(as, stranger, "select name from storage.objects where bucket_id = 'chat-media' and name = $1", [clean.path]);
      assert.equal(outsider.rows.length, 0);
      await assert.rejects(call(as, stranger, 'select public.conversation_get_messages($1)', [conversationId]), /forbidden/);

      const bad = await sendPhoto(as, buyer, conversationId);
      await admin.query("update public.chat_attachments set status = 'scanning' where id = $1", [bad.photo_id]);
      await admin.query("select public.record_chat_photo_scan($1, 'rejected')", [bad.photo_id]);
      for (const who of [buyer, vendor, ops]) {
        const rows = await call(as, who, "select name from storage.objects where bucket_id = 'chat-media' and name = $1", [bad.path]);
        assert.equal(rows.rows.length, 0, 'a refused photo cannot be opened');
      }
    },
  },
  {
    name: 'a phone number in the caption is hidden, and a photo that could not be scanned is for staff and its sender only',
    async run(ctx) {
      const { admin, as, buyer, vendor, ops, conversationId } = ctx;
      await staffOpens(ctx);
      const sent = await sendPhoto(as, buyer, conversationId, 'Call me on 0803 123 4567');
      const msg = await admin.query('select body from public.messages where id = $1', [sent.sent.message_id]);
      assert.ok(!/0803/.test(msg.rows[0].body), 'the number is hidden');
      await admin.query("update public.chat_attachments set status = 'not_scanned' where id = $1", [sent.photo_id]);
      await staffOriginal(ctx, sent.photo_id);
      const staff = await call(as, ops, "select name from storage.objects where bucket_id = 'chat-media' and name = $1", [sent.path]);
      assert.equal(staff.rows.length, 1);
      const peer = await call(as, vendor, "select name from storage.objects where bucket_id = 'chat-media' and name = $1", [sent.path]);
      assert.equal(peer.rows.length, 0);
      // Staff screens get photos through definer functions; only service_role may call this one directly (migration 192).
      const adminView = (await as({ role: 'service_role', sub: ops.userId ?? ops, aal: 'aal2' }, (c) => c.query('select public.chat_message_photos($1) as r', [sent.sent.message_id]))).rows[0].r;
      assert.equal(adminView[0].path, sent.path);
    },
  },
  {
    name: 'no more than ten photos an hour',
    async run({ as, buyer, conversationId, admin }) {
      const used = await admin.query("select count(*)::int as n from public.chat_attachments where uploader_user_id = $1 and created_at > now() - interval '1 hour'", [buyer.userId]);
      for (let i = used.rows[0].n; i < 10; i += 1) {
        await one(as, buyer, "select public.chat_start_photo($1, 'image/webp') as r", [conversationId]);
      }
      await assert.rejects(call(as, buyer, "select public.chat_start_photo($1, 'image/webp')", [conversationId]), /photo_rate_limited/);
    },
  },
];
