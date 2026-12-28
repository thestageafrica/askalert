import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mediaChat } from '../chat-media-fixtures.mjs';
import { one, staff } from '../p38-fixtures.mjs';
import { assignPlan } from '../helpers.mjs';
import { waPhone } from '../wa-client.mjs';

export const title = 'Match requests: photos are checked before a vendor sees them; a voice note becomes the request only after "I heard" is confirmed';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

/** A photo the buyer sent with the request on WhatsApp, attached to it. */
async function attach(c) {
  const open = (await c.admin.query("select id from public.threads where whatsapp_identity_id = $1 and status = 'open'", [c.phones.buyer.id])).rows[0]?.id;
  const thread = open ?? (await c.admin.query("insert into public.threads (request_id, channel, whatsapp_identity_id, status) values ($1, 'whatsapp', $2, 'open') returning id", [c.requestId, c.phones.buyer.id])).rows[0].id;
  const message = (await c.admin.query("insert into public.messages (thread_id, sender_role, channel, direction, kind, body, status) values ($1, 'buyer', 'whatsapp', 'in', 'image', '', 'sent') returning id", [thread])).rows[0].id;
  const path = `inbound/${randomUUID()}.jpg`;
  const id = (await c.admin.query(
    `insert into public.message_media (message_id, thread_id, media_kind, direction, status, storage_bucket, storage_path, mime_type)
     values ($1, $2, 'image', 'in', 'stored', 'message-media', $3, 'image/jpeg') returning id`, [message, thread, path])).rows[0].id;
  await c.admin.query("insert into storage.objects (bucket_id, name) values ('message-media', $1)", [path]);
  await c.admin.query('insert into public.request_media (request_id, message_media_id) values ($1, $2)', [c.requestId, id]);
  return { id, path };
}
const checked = (c, id, status, qr) => c.admin.query('select public.record_request_photo_check($1, $2, $3) as r', [id, status, qr]).then((r) => r.rows[0].r);
const photos = (c, side) => c.one(c.user[side], 'select public.request_photos($1) as r', [c.requestId]);
const opens = async (c, side, path) => (await c.as({ role: 'authenticated', sub: c.user[side].userId }, (x) =>
  x.query("select 1 from storage.objects where bucket_id = 'message-media' and name = $1", [path]))).rowCount;

export const tests = [
  {
    name: 'a vendor sees a request photo only once it is clean; a QR code sends it to staff; a stranger sees none',
    async run(c) {
      const p = await attach(c);
      assert.deepEqual([(await photos(c, 'buyer'))[0].status, (await photos(c, 'vendor')).length, await opens(c, 'vendor', p.path)], ['scanning', 0, 0]);
      assert.equal(await checked(c, p.id, 'clean', true), 'review');
      const support = await staff(c, 'admin_support');
      const item = (await one(c, support, 'select public.admin_media_queue() as r', [])).find((q) => q.id === p.id);
      assert.deepEqual([item.place, item.reason], ['request', 'qr']);
      await one(c, support, "select public.admin_media_decide($1, 'approve') as r", [p.id]);
      assert.deepEqual([(await photos(c, 'vendor'))[0].path, await opens(c, 'vendor', p.path)], [p.path, 1]);
      const stranger = await staff(c, 'admin_readonly');
      await assert.rejects(() => c.one(stranger, 'select public.request_photos($1) as r', [c.requestId]), /not_authorised/);
      const bad = await attach(c);
      assert.equal(await checked(c, bad.id, 'rejected', null), 'rejected');
      assert.equal(await opens(c, 'vendor', bad.path), 0);
      assert.match((await c.inbox('buyer')).at(-1).payload.body, /A photo on your request was not accepted/);
    },
  },
  {
    name: 'three photos to a request, as a setting',
    async run(c) {
      assert.equal((await c.admin.query("select value_minor as n from public.price_settings where key = 'whatsapp_photos_per_request'")).rows[0].n, 3);
    },
  },
  {
    name: 'a voice note for a request: "I heard", then Yes starts the request with those words; No throws them away; a free plan is refused',
    async run(c) {
      let taken = 0;
      const media = { ingest: async () => { taken += 1; return { status: 'stored', transcript: 'I need a plumber in Lekki. Call 0803 123 4567', lowConfidence: false }; } };
      const phone = await waPhone(c.admin, { config: { mediaDownload: true }, media });
      try {
        await phone.say('hi');
        const note = () => phone.send({ type: 'audio', audio: { id: 'v1', mime_type: 'audio/ogg' } });
        assert.match((await note()).text, /Voice notes are part of paid plans/);
        assert.equal(taken, 0);
        const buyer = (await c.admin.query('insert into auth.users (id, email) values ($1, $2) returning id', [randomUUID(), `${randomUUID()}@v.test`])).rows[0].id;
        await assignPlan(c.admin, buyer, { planId: 'plan_buyer_starter' });
        await c.admin.query('update public.whatsapp_identities set user_id = $2 where phone_e164 = $1', [phone.phoneE164, buyer]);
        const heard = await note();
        assert.match(heard.text, /^I heard: "I need a plumber in Lekki\./);
        assert.doesNotMatch(heard.text, /0803/);
        assert.match((await phone.tap('voice:no', 'No, try again')).text, /Send another voice note/);
        assert.match((await phone.tap('voice:yes', 'Yes')).text, /expired|again/i, 'the words are gone');
        await note();
        const started = await phone.tap('voice:yes', 'Yes, that is right');
        assert.doesNotMatch(started.text, /I heard/);
        assert.match(started.text, /plumb|leak|service|need/i);
      } finally {
        await phone.close();
      }
    },
  },
];
