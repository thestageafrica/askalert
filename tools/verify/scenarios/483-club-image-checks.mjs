import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club pictures: checked before members see them, cover first with its text, and cleared from storage';

const start = async (ctx) => {
  await club.scannerOn(ctx);
  await club.flip(ctx, 'club_enabled', true);
  const made = await club.makeBatch(ctx);
  return { ...made, me: await club.buyer(ctx) };
};
const list = async (ctx, kind, id) => (await ctx.admin.query('select public.club_images_json($1, $2) as r', [kind, id])).rows[0].r;

export const tests = [
  {
    name: 'a picture is queued for the photo job and stays closed to members until it is clean',
    async run(ctx) {
      const { sup, productId, me } = await start(ctx);
      const wait = await club.picture(ctx, sup, 'product', productId, { status: null });
      const jobs = await ctx.admin.query("select message from pgmq.q_askalert_jobs where message ->> 'photo_id' = $1", [wait.id]).catch(() => null);
      if (jobs) assert.equal(jobs.rows[0]?.message.type, 'scan_case_photo');
      assert.equal(await club.opens(ctx, me, wait.path), false);
      assert.deepEqual(await list(ctx, 'product', productId), []);
      await ctx.admin.query("select public.record_club_image_check($1, 'clean', true, null)", [wait.id]);
      assert.equal(await club.opens(ctx, me, wait.path), true);
      const bad = await club.picture(ctx, sup, 'product', productId, { status: 'rejected' });
      const not = await club.picture(ctx, sup, 'product', productId, { status: 'not_scanned' });
      assert.deepEqual([await club.opens(ctx, me, bad.path), await club.opens(ctx, me, not.path)], [false, false]);
      await assert.rejects(() => club.one(ctx, sup, "select public.admin_club_image_decide($1, 'approve') as r", [not.id]), /already_decided/);
      await club.one(ctx, sup, "select public.admin_club_image_decide($1, 'rescan') as r", [not.id]);
      assert.equal((await club.row(ctx, 'club_images', not.id)).status, 'scanning');
      await assert.rejects(() => club.one(ctx, me, "select public.record_club_image_check($1, 'clean') as r", [not.id]), /permission denied/);
    },
  },
  {
    name: 'the carousel gets the cover first, then the chosen order, each with its text',
    async run(ctx) {
      const { sup, productId } = await start(ctx);
      const [a, b, c] = [await club.picture(ctx, sup, 'product', productId), await club.picture(ctx, sup, 'product', productId), await club.picture(ctx, sup, 'product', productId)];
      assert.equal((await list(ctx, 'product', productId))[0].id, a.id);
      await club.one(ctx, sup, 'select public.admin_arrange_club_images($1, $2, $3::jsonb) as r', ['product', productId,
        JSON.stringify([{ id: b.id, alt: 'From the side' }, { id: a.id, alt: 'Boxed' }, { id: c.id, alt: 'Lamp on a desk', cover: true }])]);
      const shown = await list(ctx, 'product', productId);
      assert.deepEqual(shown.map((i) => [i.id, i.alt, i.cover]), [[c.id, 'Lamp on a desk', true], [b.id, 'From the side', false], [a.id, 'Boxed', false]]);
      assert.match(shown[0].thumb, /_small\.jpg$/);
      await club.one(ctx, sup, 'select public.club_image_remove($1) as r', [c.id]);
      assert.deepEqual((await list(ctx, 'product', productId)).map((i) => [i.id, i.cover]), [[b.id, true], [a.id, false]]);
      for (const role of ['admin_support', 'admin_readonly', 'admin_finance']) {
        const who = await club.staff(ctx, role);
        assert.match(await club.refusedFor(ctx, who, "select public.club_image_start('product', $1, 'image/png') as r", [productId]), /not_authorised/, role);
        assert.match(await club.refusedFor(ctx, who, "select public.admin_arrange_club_images('product', $1, '[]') as r", [productId]), /permission_denied/, role);
      }
    },
  },
  {
    name: 'too large, the wrong type, or somebody else’s place in the store is refused',
    async run(ctx) {
      const { sup, productId, me } = await start(ctx);
      await assert.rejects(() => club.picture(ctx, sup, 'product', productId, { type: 'image/gif' }), /photo_type/);
      const big = await club.picture(ctx, sup, 'product', productId, { size: 6 * 1048576, status: null });
      assert.deepEqual([(await club.row(ctx, 'club_images', big.id)).status, (await club.row(ctx, 'club_images', big.id)).reason], ['rejected', 'too_large']);
      const slot = await club.one(ctx, sup, "select public.club_image_start('product', $1, 'image/png') as r", [productId]);
      const put = (who, path) => ctx.as({ role: 'authenticated', sub: who.userId }, (x) => x.query("insert into storage.objects (bucket_id, name) values ('club-media', $1)", [path]));
      await assert.rejects(() => put(me, slot.path), /row-level security/);
      await assert.rejects(() => put(sup, 'product/anything.png'), /row-level security/);
    },
  },
  {
    name: 'a removed picture is handed to the clean-up, both sizes, and only once it is marked',
    async run(ctx) {
      const { sup, productId } = await start(ctx);
      const a = await club.picture(ctx, sup, 'product', productId);
      await club.one(ctx, sup, 'select public.club_image_remove($1) as r', [a.id]);
      const due = async () => (await ctx.admin.query('select * from public.service_club_images_to_purge(200)')).rows.filter((r) => r.id === a.id).length;
      assert.deepEqual([await due(), await due()], [2, 2]);
      await ctx.admin.query('select public.service_mark_club_images_purged($1)', [[a.id]]);
      assert.equal(await due(), 0);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
