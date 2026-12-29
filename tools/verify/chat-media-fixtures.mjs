/**
 * A buyer and vendor chat where both have the app and WhatsApp, for scenarios 462 to 476. The deployed WhatsApp bundle runs
 * against a fake Meta, a fake file store, a fake scanner, a fake QR reader and a fake speech service. Nothing goes online.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { assignPlan, signedIn } from './helpers.mjs';
import { makeChat } from './p23x-fixtures.mjs';
import { newNumber, serviceConnection, waPhone } from './wa-client.mjs';

const bundle = await import('../../supabase/functions/process-jobs/whatsapp-bundle.js');
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const PLACE = 'GPS-LEKKI';

/** Small files with the right first bytes. `jpg` and `webp` carry a location block. */
export const FILES = {
  jpg: () => new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 2 + 6 + PLACE.length, ...ascii('Exif\0\0'), ...ascii(PLACE), 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]),
  webp() {
    const chunk = (name, data) => [...ascii(name), data.length, 0, 0, 0, ...data, ...(data.length % 2 ? [0] : [])];
    const body = [...ascii('WEBP'), ...chunk('VP8X', [0x08, 0, 0, 0, 1, 0, 0, 1, 0, 0]), ...chunk('VP8 ', [1, 2, 3, 4]), ...chunk('EXIF', ascii(PLACE))];
    return new Uint8Array([...ascii('RIFF'), body.length, 0, 0, 0, ...body]);
  },
  exe: () => new Uint8Array([0x4d, 0x5a, ...new Array(60).fill(0)]),
  /** An Ogg voice note of this many seconds. */
  ogg(seconds) {
    const page = new Uint8Array(28);
    page.set(ascii('OggS'));
    new DataView(page.buffer).setUint32(6, seconds * 48000, true);
    return page;
  },
};
export const hasPlace = (bytes) => Buffer.from(bytes).toString('latin1').includes(PLACE);

export async function mediaChat(ctx, { buyerPlan = 'plan_buyer_starter', vendorPlan = 'plan_vendor_pro', scanner = true } = {}) {
  const { admin, as } = ctx;
  const c = await makeChat({ admin, as }, { involvement: 'relay' });
  const buyerId = c.buyer.userId ?? c.buyer;
  const vendorId = c.vendor.userId;
  await assignPlan(admin, buyerId, { mode: 'buyer', planId: buyerPlan });
  await assignPlan(admin, vendorId, { mode: 'vendor', planId: vendorPlan });
  await admin.query("delete from public.app_runtime_config where key = 'vendor_scanner_url'");
  if (scanner) await admin.query("insert into public.app_runtime_config (key, value) values ('vendor_scanner_url', 'https://scanner.test')");

  // Only flagged photos wait for staff here. Scenario 497 covers the setting itself, which starts at every photo.
  const photoRule = (mode, percent) => admin.query("update public.price_settings set value_minor = case key when 'photos_before_payment' then $1::int else $2::int end where key in ('photos_before_payment', 'photo_sample_percent')", [mode, percent]);
  const ruleBefore = (await admin.query("select value_minor as v from public.price_settings where key in ('photos_before_payment', 'photo_sample_percent') order by key desc")).rows.map((r) => r.v);
  await photoRule(2, 0);

  const files = new Map();
  const meta = new Map();
  let downloads = 0;
  const db = await serviceConnection(admin);
  const graph = {
    accessToken: 'x', graphVersion: 'v1', phoneNumberId: 'PNID_WA',
    async fetchImpl(url) {
      const id = String(url).split('/').pop();
      const file = meta.get(id);
      if (String(url).startsWith('https://graph.facebook.com/')) return Response.json({ url: `https://files.test/${id}`, mime_type: file.mime, file_size: file.bytes.length });
      downloads += 1;
      return new Response(file.bytes, { headers: { 'content-type': file.mime } });
    },
  };
  // The same steps as media-runtime.ts, on this database.
  const receiveChat = (input) => bundle.receiveChatMedia({
    graph, config: bundle.DEFAULT_MEDIA_CONFIG, allowed: async () => true,
    async put(path, bytes, mime) {
      files.set(path, bytes);
      await admin.query("insert into storage.objects (bucket_id, name, metadata) values ('chat-media', $1, $2)", [path, JSON.stringify({ mimetype: mime, size: bytes.length })]);
    },
    async remove(path) {
      files.delete(path);
      await admin.query("delete from storage.objects where bucket_id = 'chat-media' and name = $1", [path]);
    },
    store: async (r) => (await db.query('select public.whatsapp_media_store($1,$2,$3,$4,$5,$6,$7,$8,$9) as r',
      [r.identityId, r.conversationId, r.kind, r.wamid, r.id, r.path, r.mimeType, r.caption, r.seconds])).rows[0].r,
  }, input);

  const phones = {};
  for (const [side, userId] of [['buyer', buyerId], ['vendor', vendorId]]) {
    const waId = newNumber();
    const id = randomUUID();
    await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())',
      [id, `+${waId}`, `media-${id}`, userId]);
    phones[side] = { id, ...(await waPhone(admin, { waId, db, config: { mediaDownload: true }, media: { receiveChat } })) };
  }
  await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now())', [c.vendor.profileId, phones.vendor.id]);

  const user = { buyer: { userId: buyerId }, vendor: { userId: vendorId } };
  const one = async (who, sql, params) => (await as(signedIn(who.userId), (x) => x.query(sql, params))).rows[0].r;
  const chat = {
    ...c, admin, as, files, phones, user, one, conversationId: c.conversationId,
    downloads: () => downloads,
    photoRule,
    close: () => photoRule(...ruleBefore).then(() => db.end()),
    /** Opens the chat on this phone, as a person who has written in it before. */
    async open(side) {
      await db.query("select public.whatsapp_set_active_chat($1, $2, 'swipe')", [phones[side].id, c.conversationId]);
    },
    /** Sends a file from this side's WhatsApp. */
    async fromPhone(side, bytes, { mime = 'image/jpeg', caption, type = mime.startsWith('audio/') ? 'audio' : 'image', open = true } = {}) {
      if (open) await chat.open(side);
      const id = `m${randomUUID().slice(0, 8)}`;
      meta.set(id, { bytes, mime });
      const before = new Set((await chat.rows()).map((r) => r.id));
      const sent = await phones[side].send({ type, [type]: { id, mime_type: mime, ...(caption ? { caption } : {}) } });
      return { ...sent, row: (await chat.rows()).find((r) => !before.has(r.id)) ?? null };
    },
    /** Sends a photo from this side's app. */
    async fromApp(side, { caption = null, bytes = FILES.jpg(), type = 'image/jpeg' } = {}) {
      const slot = await one(user[side], 'select public.chat_start_photo($1, $2) as r', [c.conversationId, type]);
      await as(signedIn(user[side].userId), (x) => x.query("insert into storage.objects (bucket_id, name) values ('chat-media', $1)", [slot.path]));
      files.set(slot.path, bytes);
      const sent = await one(user[side], 'select public.chat_submit_photo($1, $2) as r', [slot.photo_id, caption]);
      return { ...sent, row: await chat.row(slot.photo_id) };
    },
    rows: async () => (await admin.query('select * from public.chat_attachments where conversation_id = $1 and message_id is not null order by created_at', [c.conversationId])).rows,
    row: async (id) => (await admin.query('select * from public.chat_attachments where id = $1', [id])).rows[0],
    /** The check job, with what the scanner, the QR reader and the speech service say. */
    async check(id, { safe = true, qr = false, text = null, heard = null, readText = false, thumb = null, redrawn = null, copyBytes = null } = {}) {
      const row = await chat.row(id);
      const found = await bundle.checkChatMedia({
        load: async () => files.get(row.storage_path),
        save: async (bytes) => { files.set(row.storage_path, bytes); },
        savedCopy: async (bytes) => { await db.query('select public.record_chat_photo_copy($1, $2)', [id, copyBytes ?? bytes]); },
        scan: async () => safe,
        saveThumb: async (bytes) => {
          const path = row.storage_path.replace(/\.[a-z0-9]+$/, '_small.jpg');
          files.set(path, bytes);
          await admin.query("insert into storage.objects (bucket_id, name) values ('chat-media', $1) on conflict do nothing", [path]);
          await db.query('select public.record_photo_thumb($1, $2)', [id, path]);
        },
        inspector: { inspect: async () => ({ hasQr: qr, textFlagged: text, ...(thumb ? { thumb } : {}), ...(redrawn ? { redrawn } : {}) }) },
        transcribe: async () => ({ text: heard, seconds: null }),
      }, { kind: row.kind, mimeType: row.mime_type, maxSeconds: 60, readText });
      return (await db.query('select public.record_chat_media_check($1,$2,$3,$4,$5,$6,$7) as r',
        [id, found.status, found.reason ?? null, found.hasQr ?? null, found.textFlagged ?? null, found.transcript ?? null, found.seconds ?? null])).rows[0].r;
    },
    /** What this person sees in the app for one file: the message and the file in it. */
    async seen(side, id) {
      const messages = await one(user[side], 'select public.conversation_get_messages($1) as r', [c.conversationId]);
      const message = messages.find((m) => (m.photos ?? []).some((p) => p.id === id));
      return { body: message?.body, file: message?.photos.find((p) => p.id === id) ?? null };
    },
    canOpen: async (side, path) => (await as(signedIn(user[side].userId), (x) =>
      x.query("select 1 from storage.objects where bucket_id = 'chat-media' and name = $1", [path]))).rowCount === 1,
    /** Everything queued for this side's WhatsApp, oldest first. */
    inbox: async (side) => (await admin.query('select idempotency_key as key, payload from public.whatsapp_outbox where identity_id = $1 order by created_at, idempotency_key', [phones[side].id])).rows,
    /** Messages counted against this person's allowance. */
    used: async (side) => Number((await admin.query(
      "select coalesce(sum(units), 0) as n from public.usage_events where user_id = $1 and type in ('relay_message', 'chat_message')", [user[side].userId])).rows[0].n),
    async pay() {
      const visit = (await admin.query(
        `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
         values ($1, $2, $3, 'plumbing', 500000, now() + interval '5 days') returning id`, [c.requestId, buyerId, c.vendor.profileId])).rows[0].id;
      const id = randomUUID();
      await admin.query(
        `insert into public.payments (id, inspection_booking_id, buyer_user_id, vendor_profile_id, purpose, amount_minor, status)
         values ($1, $2, $3, $4, 'inspection_fee', 500000, 'pending')`, [id, visit, buyerId, c.vendor.profileId]);
      await admin.query("update public.payments set status = 'paid' where id = $1", [id]);
      assert.equal((await admin.query('select public.conversation_address_unlocked($1) as r', [c.conversationId])).rows[0].r, true, 'the booking counts as paid');
    },
  };
  return chat;
}

export const NOTICE = /sent a (photo|voice note)\. Open the chat to (view|hear) it\.\n\n[^\n]*open the chat:\nhttps:\/\/\S+\/chat\/open\/\?id=/;
export const setting = (ctx, key, value) => ctx.admin.query('update public.price_settings set value_minor = $2 where key = $1', [key, value]);
export const flag = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);
