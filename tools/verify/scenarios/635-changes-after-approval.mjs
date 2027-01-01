/** Scenario 635: what an approved vendor changes about who they are, and the server's limit on service areas (migration 552). */
import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Changes after approval: saved and live, listed for staff once, reviewed by name; and the limit on service areas';

const write = (ctx, who, field, value) => club.one(ctx, who, `update public.vendor_profiles set ${field} = $1 where user_id = $2 returning ${field} as r`, [value, who.userId]);
const idOf = async (ctx, who) => (await ctx.admin.query('select id from public.vendor_profiles where user_id = $1', [who.userId])).rows[0].id;
const changes = (ctx, staff, id) => club.one(ctx, staff, 'select public.admin_vendor_changes($1) as r', [id]);
const review = (ctx, staff, c, seen = c.last_at) => club.one(ctx, staff, 'select public.admin_review_vendor_change($1, $2) as r', [c.id, seen]);
const told = async (ctx, id) => (await ctx.admin.query("select title, body, deep_link from public.admin_notifications where entity_id = $1 and dedupe_key like 'vendor_changed:%'", [id])).rows;
const status = async (ctx, id, to) => {
  await ctx.admin.query("select set_config('askalert.vendor_internal', 'on', false)");
  await ctx.admin.query('update public.vendor_profiles set status = $2 where id = $1', [id, to]);
  await ctx.admin.query("select set_config('askalert.vendor_internal', '', false)");
};
const older = (ctx, id) => ctx.admin.query("update public.vendor_profile_changes set last_changed_at = last_changed_at - interval '11 minutes' where vendor_profile_id = $1", [id]);

export const tests = [
  {
    name: 'a new name is live at once, typing is one change and one notice, and the notice carries no name',
    async run(ctx) {
      const vendor = await club.vendor(ctx);
      const id = await idOf(ctx, vendor);
      const ops = await club.staff(ctx, 'admin_operations');
      await write(ctx, vendor, 'business_name', 'First Farms');
      await older(ctx, id);
      const had = (await told(ctx, id)).length;
      for (const name of ['Secon', 'Second', 'Second Farms']) assert.equal(await write(ctx, vendor, 'business_name', name), name);
      const [top] = await changes(ctx, ops, id);
      assert.deepEqual([top.field, top.old, top.new, top.reviewed_at], ['business_name', 'First Farms', 'Second Farms', null]);
      const notes = await told(ctx, id);
      assert.equal(notes.length, had + 1);
      assert.ok(notes.every((n) => !/Farms/.test(n.title + n.body) && n.deep_link.includes(id)));
      await older(ctx, id);
      await write(ctx, vendor, 'business_name', 'Third Farms');
      assert.equal((await told(ctx, id)).length, had + 2);
    },
  },
  {
    name: 'legal name, both addresses and the RC number are listed; the About text, areas and a vendor who is not approved are not',
    async run(ctx) {
      const vendor = await club.vendor(ctx);
      const id = await idOf(ctx, vendor);
      const ops = await club.staff(ctx, 'admin_operations');
      for (const field of ['legal_name', 'home_address', 'business_address', 'rc_or_bn_number']) await write(ctx, vendor, field, `New ${field}`);
      await write(ctx, vendor, 'business_description', 'We deliver on weekdays.');
      await write(ctx, vendor, 'legal_name', ' New legal_name ');
      assert.deepEqual((await changes(ctx, ops, id)).map((c) => c.field).sort(), ['business_address', 'home_address', 'legal_name', 'rc_or_bn_number']);
      const fresh = await club.vendor(ctx);
      const freshId = await idOf(ctx, fresh);
      await status(ctx, freshId, 'draft');
      await write(ctx, fresh, 'legal_name', 'Not Approved Yet');
      assert.deepEqual(await changes(ctx, ops, freshId), []);
    },
  },
  {
    name: 'Reviewed records who and when, refuses a value nobody saw, and the list of vendors shows who waits',
    async run(ctx) {
      const vendor = await club.vendor(ctx);
      const id = await idOf(ctx, vendor);
      const ops = await club.staff(ctx, 'admin_operations');
      const support = await club.staff(ctx, 'admin_support');
      const desk = (who, filters) => club.one(ctx, who, 'select public.admin_vendor_desk($1::jsonb) as r', [JSON.stringify(filters)]);
      await write(ctx, vendor, 'legal_name', 'Ada One');
      const [seen] = await changes(ctx, ops, id);
      await write(ctx, vendor, 'legal_name', 'Ada Two');
      await assert.rejects(review(ctx, ops, seen), /changed_again/);
      const before = await desk(ops, { status: 'changed', limit: 100 });
      assert.equal(before.rows.find((r) => r.id === id).changes_open, 1);
      const [now] = await changes(ctx, support, id);
      await assert.rejects(review(ctx, support, now), /permission_denied/);
      await review(ctx, ops, now);
      assert.equal((await review(ctx, ops, now)).already, true);
      const row = (await ctx.admin.query('select reviewed_by, reviewed_at from public.vendor_profile_changes where id = $1', [now.id])).rows[0];
      assert.equal(row.reviewed_by, ops.userId);
      assert.ok(row.reviewed_at && (await changes(ctx, ops, id))[0].reviewed_by);
      const after = await desk(ops, { status: 'changed', limit: 100 });
      assert.deepEqual([after.rows.some((r) => r.id === id), after.counts.changed], [false, before.counts.changed - 1]);
      const log = (await ctx.admin.query("select payload from public.audit_log where actor = $1 and action = 'vendor_change_reviewed'", [ops.userId])).rows;
      assert.deepEqual(log.map((l) => Object.keys(l.payload).sort()), [['change_id', 'field']]);
    },
  },
  {
    name: 'nobody else can read the changes: the vendor, a buyer, read-only and finance staff, or someone signed out',
    async run(ctx) {
      const vendor = await club.vendor(ctx);
      const id = await idOf(ctx, vendor);
      for (const who of [vendor, await club.buyer(ctx), await club.staff(ctx, 'admin_readonly'), await club.staff(ctx, 'admin_finance')]) await assert.rejects(changes(ctx, who, id), /permission_denied/);
      await assert.rejects(club.one(ctx, vendor, 'select count(*) as r from public.vendor_profile_changes', []), /permission denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_vendor_changes($1)', [id])), /permission denied/);
      const readonly = await club.staff(ctx, 'admin_readonly');
      const desk = await club.one(ctx, readonly, "select public.admin_vendor_desk('{}'::jsonb) as r", []);
      assert.ok(desk.counts.changed === 0 && desk.rows.every((r) => r.changes_open === null));
    },
  },
  {
    name: 'the server refuses more areas than the setting, lets a vendor over a lowered limit save and take away, and only a super admin sets it',
    async run(ctx) {
      const vendor = await club.vendor(ctx);
      const areas = (n) => Array.from({ length: n }, (_, i) => `lagos:area-${i}`);
      const limit = async () => (await ctx.admin.query("select value_minor as v, default_minor as d from public.price_settings where key = 'vendor_max_service_areas'")).rows[0];
      assert.deepEqual(await limit(), { v: 15, d: 15 });
      assert.equal((await write(ctx, vendor, 'area_slugs', areas(15))).length, 15);
      await assert.rejects(write(ctx, vendor, 'area_slugs', areas(16)), /too_many_service_areas: 15/);
      const boss = await club.staff(ctx, 'admin_super');
      const set = (who, n) => club.one(ctx, who, "select public.admin_save_usage_setting('vendor_max_service_areas', $1, 'Scenario check of the limit') as r", [n]);
      await assert.rejects(set(await club.staff(ctx, 'admin_operations'), 5), /permission_denied/);
      await set(boss, 5);
      const upsert = (list) => club.one(ctx, vendor, `insert into public.vendor_profiles (user_id, display_name, area_slugs) values ($1, 'Kept Name', $2)
        on conflict (user_id) do update set display_name = excluded.display_name, area_slugs = excluded.area_slugs returning cardinality(area_slugs) as r`, [vendor.userId, list]);
      assert.equal(await upsert(areas(15)), 15, 'the same areas with another detail changed');
      assert.equal(await upsert(areas(9)), 9, 'fewer areas, still over');
      await assert.rejects(upsert([...areas(8), 'lagos:other']), /too_many_service_areas: 5/);
      assert.ok((await ctx.admin.query("select 1 from public.price_changes where key = 'vendor_max_service_areas' and new_value = '5'")).rowCount === 1);
      await set(boss, 15);
    },
  },
  cleanup,
];
