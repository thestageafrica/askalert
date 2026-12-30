/** Scenario 591: everyone in the photo review path is told, once, and staff can open the photo they must check (migration 504). */
import assert from 'node:assert/strict';
import { opensFile, row, rpc, scannerOn, staff, workPhoto } from '../p44-fixtures.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';
import { createVendor } from '../helpers.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Photo review notices: staff when one waits, the vendor when it is decided';

const BUCKET = 'vendor-portfolio';
const told = async (ctx, who) => (await ctx.admin.query("select event_type, body, url, mode from public.notifications where user_id = $1 and event_type like 'work_photo.%' order by created_at", [who.userId])).rows;
const waiting = async (ctx) => (await row(ctx, "select count(*)::int as n from public.admin_notifications where entity_type = 'vendor_portfolio'")).n;
const decide = (ctx, who, id, how, why = null) => rpc(ctx, who, 'select public.admin_media_decide($1, $2, $3) as r', [id, how, why]);

export const tests = [
  {
    name: 'a work photo that waits is announced to staff once for a batch, with the right page, and staff can open both copies',
    async run(ctx) {
      await scannerOn(ctx);
      await ctx.admin.query("delete from public.admin_notifications where entity_type = 'vendor_portfolio'");
      const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const [a, b] = [await workPhoto(ctx, v), await workPhoto(ctx, v)];
      const n = await waiting(ctx);
      // Two when the ten minutes turn over between the photos.
      assert.ok(n === 1 || n === 2, `staff notices: ${n}`);
      const note = await row(ctx, "select deep_link, body from public.admin_notifications where entity_type = 'vendor_portfolio' order by created_at limit 1");
      assert.equal(note.deep_link, '/media-checks/');
      assert.doesNotMatch(note.body, /vendor-portfolio|\.jpg|@|\d{4}/);
      const support = await staff(ctx, 'admin_support');
      const small = a.path.replace(/\.[a-z]+$/, '_small.jpg');
      await ctx.admin.query("insert into storage.objects (bucket_id, name, metadata) values ($1, $2, '{}')", [BUCKET, small]);
      const item = (await rpc(ctx, support, 'select public.admin_media_queue() as r')).find((i) => i.id === a.id);
      assert.equal(item.thumb, small);
      assert.deepEqual([await opensFile(ctx, support, BUCKET, small), await opensFile(ctx, support, BUCKET, a.path), await opensFile(ctx, await newBuyer(ctx.admin), BUCKET, a.path)], [true, true, false]);
      assert.deepEqual(await told(ctx, v), []);

      await decide(ctx, support, a.id, 'approve');
      await decide(ctx, support, b.id, 'refuse', 'contact_details');
      const [yes, no] = await told(ctx, v);
      assert.deepEqual([yes.event_type, yes.url, yes.mode], ['work_photo.approved', '/vendor/profile/', 'vendor']);
      assert.equal(no.event_type, 'work_photo.refused');
      assert.match(no.body, /contact or payment details/);
      await rpc(ctx, support, "select public.admin_portfolio_remove($1, 'Not their own work') as r", [a.id]);
      const last = (await told(ctx, v)).at(-1);
      assert.equal(last.event_type, 'work_photo.removed');
      assert.doesNotMatch(last.body, /Not their own work/);
    },
  },
  {
    name: 'a person reads only their own notices, and nobody can call the new functions',
    async run(ctx) {
      const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const other = await newBuyer(ctx.admin);
      await ctx.admin.query("select public.notify($1, 'vendor', 'work_photo.approved')", [v.userId]);
      const seen = async (who) => (await ctx.as({ role: 'authenticated', sub: who.userId }, (c) => c.query('select user_id from public.notifications'))).rows.map((r) => r.user_id);
      assert.ok((await seen(v)).every((id) => id === v.userId) && (await seen(v)).length > 0);
      assert.ok((await seen(other)).every((id) => id === other.userId));
      const open = await ctx.admin.query(`select proname from pg_proc where proname in ('tell_staff_media_waiting', 'tell_vendor_photo_decided', 'media_ten_minutes')
        and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute'))`);
      assert.deepEqual(open.rows, []);
      assert.equal((await ctx.admin.query("select 1 from pg_policies where tablename = 'notifications' and policyname = 'second_step_required' and permissive = 'RESTRICTIVE'")).rowCount, 1);
    },
  },
];
