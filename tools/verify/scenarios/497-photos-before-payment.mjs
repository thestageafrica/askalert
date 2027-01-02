import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';
import { one, staff } from '../p38-fixtures.mjs';

export const title = 'Photos before payment: every photo or a random sample goes to staff; a photo nobody could look at always waits; WhatsApp photos get a small copy';

const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const save = (c, who, key, value) => one(c, who, 'select public.admin_save_usage_setting($1, $2, $3) as r', [key, value, 'after the first week of the pilot']);
const reason = async (c, id) => (await c.row(id)).reason;
const photo = async (c, found) => {
  const { row } = await c.fromPhone('vendor', FILES.jpg());
  return { id: row.id, path: row.storage_path, status: await c.check(row.id, found) };
};

export async function setup(ctx) {
  const c = await mediaChat(ctx);
  await c.photoRule(1, 20);
  return { ...c, boss: await staff(ctx, 'admin_super'), support: await staff(ctx, 'admin_support') };
}
export const teardown = (c) => c.close();

export const tests = [
  {
    name: 'to begin with, a clean photo with no QR code still waits for staff, and the sender reads only "being checked"',
    async run(c) {
      assert.match(source('supabase/migrations/20261211000407_photos_before_payment.sql'), /'photos_before_payment', 1, 1, 2, .*\n.*'photo_sample_percent', 20, 0, 100,/, 'the values it starts with');
      const sent = await photo(c, {});
      assert.deepEqual([sent.status, await reason(c, sent.id)], ['review', 'every_photo']);
      assert.equal((await c.seen('vendor', sent.id)).file.status, 'review');
      assert.doesNotMatch(JSON.stringify(await c.inbox('vendor')), /every_photo|staff|sample/);
    },
  },
  {
    name: 'only a super admin changes it, with a reason and a history; the sample decides the rest',
    async run(c) {
      await assert.rejects(() => save(c, c.support, 'photos_before_payment', 2), /permission_denied/);
      await assert.rejects(() => save(c, c.boss, 'photos_before_payment', 3), /out_of_bounds/);
      await save(c, c.boss, 'photos_before_payment', 2);
      const top = (await one(c, c.boss, 'select public.admin_get_usage_settings() as r', [])).history[0];
      assert.deepEqual([top.key, top.old, top.new], ['photos_before_payment', '1', '2']);

      await save(c, c.boss, 'photo_sample_percent', 0);
      assert.equal((await photo(c, {})).status, 'clean');
      await save(c, c.boss, 'photo_sample_percent', 100);
      const picked = await photo(c, {});
      assert.deepEqual([picked.status, await reason(c, picked.id)], ['review', 'sample']);
      await save(c, c.boss, 'photo_sample_percent', 20);
      const { n } = (await c.admin.query("select count(*)::int as n from generate_series(1, 4000) where public.photo_review_reason(false, null, false) = 'sample'")).rows[0];
      assert.ok(n > 640 && n < 960, `about 20 in 100: ${n} of 4000`);
      const flagged = await photo(c, { qr: true });
      assert.equal(await reason(c, flagged.id), 'qr', 'a flagged photo is never left to the sample');
    },
  },
  {
    name: 'a WhatsApp photo gets a small copy that both sides may open once the photo is delivered; a job cannot point it elsewhere',
    async run(c) {
      await c.photoRule(2, 0);
      const sent = await photo(c, { thumb: new Uint8Array([1]) });
      const row = await c.row(sent.id);
      assert.deepEqual([row.thumb_path, row.thumb_status], [sent.path.replace('.jpg', '_small.jpg'), 'clean']);
      assert.equal((await c.seen('buyer', sent.id)).file.thumb, row.thumb_path);
      assert.equal(await c.canOpen('buyer', row.thumb_path), true);
      const point = (who, path) => c.as(who, (x) => x.query('select public.record_photo_thumb($1, $2) as r', [sent.id, path]));
      assert.equal((await point({ role: 'service_role' }, 'another/file_small.jpg')).rows[0].r, false);
      await assert.rejects(() => point({ role: 'authenticated', sub: c.user.vendor.userId }, row.thumb_path), /permission denied/);
    },
  },
  {
    name: 'after payment a photo goes on, except one that could not be drawn or looked at',
    async run(c) {
      await c.photoRule(1, 20);
      await c.pay();
      assert.equal((await photo(c, {})).status, 'clean');
      const unknown = await photo(c, { qr: null });
      assert.deepEqual([unknown.status, await reason(c, unknown.id)], ['review', 'qr_not_checked']);
    },
  },
  {
    name: 'the rollback of 407 runs and the migration applies again',
    async run(c) {
      await c.admin.query('begin');
      try {
        // Later settings use units that came with or after 407; they come off first.
        await c.admin.query("delete from public.price_settings where unit not in ('naira', 'count', 'percent', 'mb', 'kb', 'seconds', 'minutes', 'hours', 'days') or grp = 'staged'");
        await c.admin.query(source('supabase/rollbacks/20261211000407_photos_before_payment.down.sql'));
        assert.equal((await c.admin.query("select to_regprocedure('public.photo_review_reason(boolean, boolean, boolean)') as f")).rows[0].f, null);
        await c.admin.query(source('supabase/migrations/20261211000407_photos_before_payment.sql'));
      } finally {
        await c.admin.query('rollback');
      }
    },
  },
];
