/** Scenario 516: work photos (migration 442): who may add them, the checks, staff decisions, order and words, and clean-up. */
import assert from 'node:assert/strict';
import { opensFile, row, rpc, scannerOn, staff, withSetting, workPhoto } from '../p44-fixtures.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';
import { createVendor } from '../helpers.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Vendor work photos: approved vendors only, checked like a photo before payment, never a sign-up picture, and gone with the account';

const BUCKET = 'vendor-portfolio';
const vendorOf = (ctx, status = 'approved') => createVendor(ctx.admin, ctx.as, { status });
const page = (ctx, who, vendor, offset = 0) => rpc(ctx, who, 'select public.vendor_portfolio_page($1, $2) as r', [vendor.profileId, offset]);
const relaxed = (ctx, fn) => withSetting(ctx, 'photos_before_payment', 2, () => withSetting(ctx, 'photo_sample_percent', 0, fn));

export const tests = [
  {
    name: 'a vendor who is not approved cannot add photos, and an approved one is held to type, size and count',
    async run(ctx) {
      await scannerOn(ctx);
      const draft = await vendorOf(ctx, 'draft');
      await assert.rejects(() => workPhoto(ctx, draft), /vendor_not_approved/);
      assert.equal((await rpc(ctx, draft, 'select public.portfolio_mine() as r')).approved, false);
      const v = await vendorOf(ctx);
      await assert.rejects(() => workPhoto(ctx, v, { type: 'image/gif' }), /photo_type/);
      assert.deepEqual((await workPhoto(ctx, v, { size: 6 * 1048576 })).sent.reason, 'too_large');
      await withSetting(ctx, 'portfolio_max_images', 1, async () => {
        await workPhoto(ctx, v);
        await assert.rejects(() => workPhoto(ctx, v), /photo_limit/);
      });
      await assert.rejects(async () => rpc(ctx, await newBuyer(ctx.admin), "select public.portfolio_start('image/png') as r"), /not_authorised/);
    },
  },
  {
    name: 'with every photo checked (as set today) it waits for staff: the vendor sees it, buyers do not, until it is approved',
    async run(ctx) {
      await scannerOn(ctx);
      const v = await vendorOf(ctx);
      const buyer = await newBuyer(ctx.admin);
      const p = await workPhoto(ctx, v);
      const mine = (await rpc(ctx, v, 'select public.portfolio_mine() as r')).images[0];
      assert.deepEqual([mine.status, mine.reason], ['review', 'every_photo']);
      assert.deepEqual([await opensFile(ctx, v, BUCKET, p.path), await opensFile(ctx, buyer, BUCKET, p.path), (await page(ctx, buyer, v)).total], [true, false, 0]);
      const support = await staff(ctx, 'admin_support');
      const waiting = (await rpc(ctx, support, 'select public.admin_media_queue() as r')).find((i) => i.id === p.id);
      assert.deepEqual([waiting.place, waiting.source], ['portfolio', 'in_app']);
      const opened = await rpc(ctx, support, "select public.admin_open_media_original($1, 'Reading the sign on the van') as r", [p.id]);
      assert.deepEqual([opened.path, opened.bucket], [p.path, BUCKET]);
      await assert.rejects(async () => rpc(ctx, await staff(ctx, 'admin_readonly'), "select public.admin_media_decide($1, 'approve') as r", [p.id]), /permission_denied/);
      await rpc(ctx, support, "select public.admin_media_decide($1, 'approve') as r", [p.id]);
      assert.deepEqual([await opensFile(ctx, buyer, BUCKET, p.path), (await page(ctx, buyer, v)).total], [true, 1]);
      assert.equal((await row(ctx, "select action from public.audit_log where record_id = $1 and action like '%approve'", [p.id])).action, 'portfolio_photo_approve');
    },
  },
  {
    name: 'under the relaxed setting a clean photo shows at once, but a QR code, an unread code or an unscanned file never does',
    async run(ctx) {
      await scannerOn(ctx);
      const v = await vendorOf(ctx);
      const status = async (p) => (await row(ctx, 'select status, reason from public.vendor_portfolio where id = $1', [p.id]));
      await relaxed(ctx, async () => {
        assert.deepEqual(await status(await workPhoto(ctx, v)), { status: 'clean', reason: null });
        assert.deepEqual(await status(await workPhoto(ctx, v, { qr: true })), { status: 'review', reason: 'qr' });
        assert.deepEqual(await status(await workPhoto(ctx, v, { qr: null })), { status: 'review', reason: 'qr_not_checked' });
        assert.deepEqual(await status(await workPhoto(ctx, v, { status: 'rejected' })), { status: 'rejected', reason: 'unsafe_file' });
        const not = await workPhoto(ctx, v, { status: 'not_scanned' });
        const support = await staff(ctx, 'admin_support');
        await assert.rejects(() => rpc(ctx, support, "select public.admin_media_decide($1, 'approve') as r", [not.id]), /not_scanned/);
      });
      assert.equal((await page(ctx, await newBuyer(ctx.admin), v)).total, 1);
    },
  },
  {
    name: 'order, cover, words, category and hiding are saved together; contact details in the words are masked; twelve to a page',
    async run(ctx) {
      await scannerOn(ctx);
      const v = await vendorOf(ctx);
      const buyer = await newBuyer(ctx.admin);
      await relaxed(ctx, async () => {
        const [a, b, c] = [await workPhoto(ctx, v), await workPhoto(ctx, v), await workPhoto(ctx, v)];
        const save = (who, list) => rpc(ctx, who, 'select public.portfolio_save($1::jsonb) as r', [JSON.stringify(list)]);
        await assert.rejects(() => save(v, [{ id: a.id, category: 'rocketry' }]), /category_invalid/);
        await save(v, [{ id: b.id, caption: 'New sink. Call 08031234567' }, { id: a.id, hidden: true }, { id: c.id, cover: true, alt: 'A tiled bathroom', category: 'plumbing' }]);
        const seen = await page(ctx, buyer, v);
        assert.deepEqual(seen.images.map((i) => i.id), [c.id, b.id]);
        assert.equal(seen.images[0].alt, 'A tiled bathroom');
        assert.doesNotMatch(seen.images[1].caption, /0803/);
        assert.equal(await opensFile(ctx, buyer, BUCKET, a.path), false);
        await assert.rejects(async () => save(await vendorOf(ctx), [{ id: b.id }]), /images_invalid/);
        for (let i = 0; i < 11; i += 1) await workPhoto(ctx, v);
        assert.deepEqual([(await page(ctx, buyer, v)).images.length, (await page(ctx, buyer, v, 12)).images.length], [12, 1]);
      });
    },
  },
  {
    name: 'staff take one down with a reason; the vendor removes one; removed files go to the clean-up list once',
    async run(ctx) {
      await scannerOn(ctx);
      const v = await vendorOf(ctx);
      await relaxed(ctx, async () => {
        const [a, b] = [await workPhoto(ctx, v), await workPhoto(ctx, v)];
        const support = await staff(ctx, 'admin_support');
        await assert.rejects(() => rpc(ctx, support, "select public.admin_portfolio_remove($1, '') as r", [a.id]), /reason_required/);
        await rpc(ctx, support, "select public.admin_portfolio_remove($1, 'Not the vendor’s own work') as r", [a.id]);
        assert.equal((await row(ctx, 'select is_cover from public.vendor_portfolio where id = $1', [b.id])).is_cover, true);
        await assert.rejects(async () => rpc(ctx, await vendorOf(ctx), 'select public.portfolio_remove($1) as r', [b.id]), /not_authorised/);
        await rpc(ctx, v, 'select public.portfolio_remove($1) as r', [b.id]);
        const files = (await ctx.admin.query('select id, storage_path from public.service_portfolio_to_purge(200)')).rows.filter((r) => [a.id, b.id].includes(r.id));
        assert.equal(files.length, 4);
        await ctx.admin.query('select public.service_mark_portfolio_purged($1)', [[a.id, b.id]]);
        assert.equal((await ctx.admin.query('select id from public.service_portfolio_to_purge(200)')).rows.filter((r) => [a.id, b.id].includes(r.id)).length, 0);
      });
    },
  },
  {
    name: 'asking to delete the account takes every photo down, and a suspended vendor’s photos close to buyers',
    async run(ctx) {
      await scannerOn(ctx);
      const buyer = await newBuyer(ctx.admin);
      await relaxed(ctx, async () => {
        const [gone, paused] = [await vendorOf(ctx), await vendorOf(ctx)];
        await ctx.admin.query("insert into public.profiles (id, display_name) values ($1, 'V') on conflict (id) do nothing", [gone.userId]);
        const [p, q] = [await workPhoto(ctx, gone), await workPhoto(ctx, paused)];
        await rpc(ctx, gone, "select public.request_account_deletion('bye')::text as r");
        assert.ok((await row(ctx, 'select removed_at from public.vendor_portfolio where id = $1', [p.id])).removed_at);
        await ctx.admin.query(`do $$ begin perform set_config('askalert.vendor_internal', 'on', true); update public.vendor_profiles set status = 'suspended' where id = '${paused.profileId}'; end $$`);
        assert.deepEqual([await opensFile(ctx, buyer, BUCKET, q.path), (await page(ctx, buyer, paused)).total], [false, 0]);
      });
    },
  },
  {
    name: 'no face check or sign-up picture can get in: every photo has its own path in its own bucket, made by the server',
    async run(ctx) {
      const v = await vendorOf(ctx);
      const slot = await rpc(ctx, v, "select public.portfolio_start('image/jpeg') as r");
      assert.equal(slot.path, `${v.profileId}/${slot.image_id}.jpg`);
      const put = (bucket, name) => ctx.as({ role: 'authenticated', sub: v.userId }, (c) => c.query("insert into storage.objects (bucket_id, name, metadata) values ($1, $2, '{}')", [bucket, name]));
      await assert.rejects(() => put(BUCKET, `${v.profileId}/face.jpg`), /row-level security/);
      const src = (await ctx.admin.query("select string_agg(pg_get_functiondef(p.oid), ' ') as s from pg_proc p where p.proname ~ '^(portfolio_|vendor_portfolio|vendor_card|admin_portfolio)'")).rows[0].s;
      assert.doesNotMatch(src, /vendor-documents|vendor_documents|live_face|bytid|avatars-pending/i);
    },
  },
];
