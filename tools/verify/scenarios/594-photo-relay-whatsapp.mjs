/** Scenario 594: a photo from one WhatsApp to the other (migration 508). Everything is behind chat_media_into_whatsapp, which is off. */
import assert from 'node:assert/strict';
import { FILES, NOTICE, flag, mediaChat } from '../chat-media-fixtures.mjs';
import { createAdmin } from '../helpers.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Photos from WhatsApp to WhatsApp: the text first, then our checked copy, inside the window and the size limits';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = async (c) => { await flag(c, 'chat_media_into_whatsapp', false); await c.close(); };

const CHECKED = 'A photo with this message is being checked. It comes here once it is checked.';
const IN_APP = 'This message has a photo. Open the app to see it.';
const ours = { redrawn: { bytes: FILES.jpg(), mimeType: 'image/jpeg' } };
/** What one step added to this side's WhatsApp. */
async function added(c, side, step) {
  const before = (await c.inbox(side)).map((m) => m.key);
  const result = await step();
  return { result, rows: (await c.inbox(side)).filter((m) => !before.includes(m.key)) };
}
const notices = async (c, side) => (await c.admin.query("select event_type, title, body, url, mode from public.notifications where user_id = $1 order by created_at", [c.user[side].userId])).rows;
const quietFor = (c, side, ago) => c.admin.query('update public.whatsapp_identities set last_inbound_at = now() - $2::interval where id = $1', [c.phones[side].id, ago]);

export const tests = [
  {
    name: 'Switch off: the text has no added line, and a passed photo is only announced with a link',
    async run(c) {
      assert.equal((await c.admin.query("select enabled from public.feature_switches where key = 'chat_media_into_whatsapp'")).rows[0].enabled, false);
      const first = await added(c, 'buyer', () => c.fromPhone('vendor', FILES.jpg(), { caption: 'The old pump' }));
      assert.equal(first.rows.length, 1);
      assert.match(first.rows[0].payload.body, /The old pump/);
      assert.ok(!first.rows[0].payload.body.includes(CHECKED) && !first.rows[0].payload.body.includes(IN_APP));
      const second = await added(c, 'buyer', () => c.check(first.result.row.id, ours));
      assert.equal(second.rows.length, 1);
      assert.match(second.rows[0].payload.body, NOTICE);
    },
  },
  {
    name: 'Switch on: the text and one line at once, then one picture with the caption; the photo stays in the app',
    async run(c) {
      await flag(c, 'chat_media_into_whatsapp', true);
      const first = await added(c, 'buyer', () => c.fromPhone('vendor', FILES.jpg(), { caption: 'The new pump' }));
      assert.equal(first.rows.length, 1);
      assert.notEqual(first.rows[0].payload.kind, 'image');
      assert.ok(first.rows[0].payload.body.includes(`The new pump\n\n${CHECKED}`));
      const { row } = first.result;
      const second = await added(c, 'buyer', () => c.check(row.id, ours));
      assert.equal(second.rows.length, 1);
      const p = second.rows[0].payload;
      assert.deepEqual([p.kind, p.storageBucket, p.storagePath, p.mimeType, p.serviceWindowOnly, p.body, p.buttons], ['image', 'chat-media', row.storage_path, 'image/jpeg', true, undefined, undefined]);
      assert.match(p.caption, /sent a photo\.\nThe new pump$/);
      assert.equal(p.conversationId, c.conversationId);
      assert.equal((await c.seen('buyer', row.id)).file.status, 'clean');
      assert.ok((await notices(c, 'buyer')).some((n) => /sent a photo/i.test(n.body)));
    },
  },
  {
    name: 'Without words nothing goes until the photo has passed, by staff too',
    async run(c) {
      const first = await added(c, 'buyer', () => c.fromPhone('vendor', FILES.jpg()));
      assert.equal(first.rows.length, 0);
      const { row } = first.result;
      assert.equal((await added(c, 'buyer', () => c.check(row.id, { ...ours, qr: true }))).rows.length, 0);
      const staff = await createAdmin(c.admin, 'admin_support');
      const passed = await added(c, 'buyer', () => c.one(staff, "select public.admin_media_decide($1, 'approve') as r", [row.id]));
      assert.deepEqual(passed.rows.map((r) => r.payload.kind), ['image']);
      assert.match(passed.rows[0].payload.caption, /sent a photo\.$/);
    },
  },
  {
    name: 'Never the original: a photo we could not draw again, one over 5 MB and a WebP are announced with a link',
    async run(c) {
      const cases = [
        [FILES.jpg(), 'image/jpeg', {}],
        [FILES.jpg(), 'image/jpeg', { ...ours, copyBytes: 5 * 1024 * 1024 + 1 }],
        [FILES.webp(), 'image/webp', { redrawn: { bytes: FILES.webp(), mimeType: 'image/webp' } }],
      ];
      for (const [bytes, mime, check] of cases) {
        const { row } = await c.fromPhone('vendor', bytes, { mime });
        const { rows } = await added(c, 'buyer', () => c.check(row.id, check));
        assert.deepEqual(rows.map((r) => r.payload.kind === 'image'), [false]);
        assert.match(rows[0].payload.body, NOTICE);
      }
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      const limit = await added(c, 'buyer', () => c.check(row.id, { ...ours, copyBytes: 5 * 1024 * 1024 }));
      assert.deepEqual(limit.rows.map((r) => r.payload.kind), ['image']);
    },
  },
  {
    name: 'Window closed: no picture and no template that is not live; the notice in the app is there',
    async run(c) {
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      await quietFor(c, 'buyer', '25 hours');
      const before = (await notices(c, 'buyer')).length;
      assert.deepEqual((await added(c, 'buyer', () => c.check(row.id, ours))).rows, []);
      assert.equal((await notices(c, 'buyer')).length, before + 1);
      await quietFor(c, 'buyer', '1 minute');
    },
  },
  {
    name: 'A photo sent in the app: the text and "open the app", once, and never a picture',
    async run(c) {
      const first = await added(c, 'buyer', () => c.fromApp('vendor', { caption: 'See the crack' }));
      assert.equal(first.rows.length, 1);
      assert.ok(first.rows[0].payload.body.includes(`See the crack\n\n${IN_APP}`));
      const before = (await notices(c, 'buyer')).length;
      assert.deepEqual((await added(c, 'buyer', () => c.check(first.result.row.id, ours))).rows, []);
      assert.equal((await notices(c, 'buyer')).length, before + 1);
      const bare = await added(c, 'buyer', () => c.fromApp('vendor'));
      assert.equal(bare.rows.length, 0);
      const told = await added(c, 'buyer', () => c.check(bare.result.row.id, ours));
      assert.deepEqual(told.rows.map((r) => r.payload.kind === 'image'), [false]);
      assert.match(told.rows[0].payload.body, NOTICE);
    },
  },
  {
    name: 'Not accepted: nothing on either WhatsApp, and the sender reads why in the app',
    async run(main) {
      const c = await mediaChat(main);
      try {
      for (const send of [() => c.fromPhone('vendor', FILES.jpg()), () => c.fromApp('vendor')]) {
        const { row } = await send();
        const own = (await c.inbox('vendor')).length;
        assert.deepEqual((await added(c, 'buyer', () => c.check(row.id, { safe: false }))).rows, []);
        assert.equal((await c.inbox('vendor')).length, own);
        const last = (await notices(c, 'vendor')).at(-1);
        assert.deepEqual([last.event_type, last.title, last.mode], ['chat_photo.refused', 'Photo not accepted', 'vendor']);
        assert.match(last.body, /did not pass the safety check/);
        assert.equal(last.url, `/vendor/chat/open/?id=${c.conversationId}`);
      }
      } finally { await c.close(); }
    },
  },
  {
    name: 'A sender on the free plan: the text says open the app, and no picture follows',
    async run(c) {
      const free = await mediaChat(c, { vendorPlan: 'plan_vendor_free' });
      try {
        const first = await added(free, 'buyer', () => free.fromPhone('vendor', FILES.jpg(), { caption: 'Free plan photo' }));
        assert.ok(first.rows[0].payload.body.includes(IN_APP));
        assert.deepEqual((await added(free, 'buyer', () => free.check(first.result.row.id, ours))).rows, []);
      } finally { await free.close(); }
    },
  },
  {
    name: 'The size of our copy is written by the server alone',
    async run(c) {
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      await assert.rejects(c.one(c.user.vendor, 'select public.record_chat_photo_copy($1, 1) as r', [row.id]), /permission denied/);
      await assert.rejects(c.one(c.user.vendor, "select public.chat_photo_words('in_app') as r", []), /permission denied/);
    },
  },
];
