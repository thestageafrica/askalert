import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
export const title = 'Admin, Ivy Club: members by ID, the file without names, and who is interested in a shipment';

const members = (ctx, who, filter = {}, all = false) => club.one(ctx, who, "select public.admin_club_list('members', $1, 1, $2) as r", [filter, all]);
const interested = (ctx, who, batch, page = 1) => club.one(ctx, who, 'select public.admin_club_interest($1, $2) as r', [batch, page]);
const joined = async (ctx, name) => {
  const who = await club.buyer(ctx);
  await ctx.admin.query('update public.profiles set display_name = $2 where id = $1', [who.userId, name]);
  await ctx.admin.query("insert into public.club_members (user_id, side) values ($1, 'import') on conflict do nothing", [who.userId]);
  const ids = await club.one(ctx, who, 'select public.my_person_ids() as r');
  return { ...who, ...ids };
};

export const tests = [
  {
    name: 'the Members list has both IDs and the name, and finds a member by either ID however it is typed',
    async run(ctx) {
      const me = await joined(ctx, 'Ngozi Scenario');
      const ops = await club.staff(ctx, 'admin_operations');
      for (const search of [me.club, me.user, me.club.toLowerCase().replace('-', ' '), me.user.replaceAll('-', '')]) {
        const found = await members(ctx, ops, { search });
        assert.deepEqual(found.rows.map((r) => [r.member_code, r.user_code, r.name, r.level, r.orders]), [[me.club, me.user, 'Ngozi Scenario', 'member', 0]]);
      }
      assert.equal((await members(ctx, ops, { search: 'IVY-ZZZZZ' })).total, 0);
      assert.ok((await members(ctx, ops, { search: '  ' })).total > 0);
      await assert.rejects(members(ctx, await club.staff(ctx, 'admin_finance'), {}), /permission_denied/);
    },
  },
  {
    name: 'the file has the IDs and never a name, a phone or an email',
    async run(ctx) {
      const me = await joined(ctx, 'Secret Name');
      const file = await members(ctx, await club.staff(ctx, 'admin_support'), {}, true);
      const row = file.rows.find((r) => r.member_code === me.club);
      assert.deepEqual([row.user_code, row.name], [me.user, null]);
      assert.ok(file.rows.every((r) => r.name === null));
      assert.doesNotMatch(JSON.stringify(file.rows), /Secret Name|@|\+234/);
    },
  },
  {
    name: 'who is interested: newest first, the totals of the shipment, paid or not, and the price for a super admin only',
    async run(ctx) {
      const [a, b, c] = [await joined(ctx, 'First'), await joined(ctx, 'Second'), await club.buyer(ctx)];
      const made = await club.openBatch(ctx, { target: 3, maxUnits: 5 }, [a, b, c]);
      await ctx.admin.query("update public.club_interest set units = 2, ceiling_minor = 900000000, updated_at = now() + interval '1 minute' where batch_id = $1 and user_id = $2", [made.batchId, b.userId]);
      const placed = await club.checkout(ctx, a, made.batchId);
      await club.pay(ctx, placed.payment_id);
      const seen = await interested(ctx, made.sup, made.batchId);
      const top = await club.one(ctx, made.sup, 'select public.admin_club_demand($1) as r', [made.batchId]);
      assert.deepEqual([seen.people, seen.units, seen.paid, seen.rows.length], [top.people, top.units, 1, top.people]);
      assert.equal(seen.rows.reduce((n, r) => n + r.units, 0), top.units);
      assert.deepEqual([seen.rows[0].name, seen.rows[0].member_code, seen.rows[0].user_code, seen.rows[0].price_minor, seen.rows[0].any_price], ['Second', b.club, b.user, 900000000, false]);
      assert.deepEqual(seen.rows.filter((r) => r.paid).map((r) => r.user_id), [a.userId]);
      assert.equal(seen.rows.find((r) => r.user_id === c.userId).member_code, null);
      assert.deepEqual([...new Set(seen.rows.flatMap((r) => Object.keys(r)))].sort(), ['any_price', 'at', 'member_code', 'name', 'paid', 'price_minor', 'units', 'user_code', 'user_id']);
      const ops = await interested(ctx, await club.staff(ctx, 'admin_operations'), made.batchId);
      assert.deepEqual([ops.prices, ops.rows.every((r) => r.price_minor === null)], [false, true]);
      assert.deepEqual((await interested(ctx, made.sup, made.batchId, 2)).rows, []);
    },
  },
  {
    name: 'opening it changes nothing in the shipment, leaves a line in the audit log, and is closed to finance, buyers and visitors',
    async run(ctx) {
      const made = await club.makeBatch(ctx);
      await club.flip(ctx, 'club_enabled', true);
      await club.interest(ctx, await joined(ctx, 'Only'), made.batchId);
      const state = async () => (await ctx.admin.query("select (select to_jsonb(b) from public.club_batches b where id = $1) as b, (select jsonb_agg(to_jsonb(i)) from public.club_interest i where batch_id = $1) as i", [made.batchId])).rows[0];
      const before = await state();
      const support = await club.staff(ctx, 'admin_support');
      await interested(ctx, support, made.batchId);
      assert.deepEqual(await state(), before);
      assert.equal((await ctx.admin.query("select 1 from public.audit_log where actor = $1 and action = 'staff_read' and table_name = 'club_interest' and record_id = $2", [support.userId, made.batchId])).rowCount, 1);
      for (const who of [await club.staff(ctx, 'admin_finance'), await club.buyer(ctx)]) await assert.rejects(interested(ctx, who, made.batchId), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_club_interest($1)', [made.batchId])), /permission denied/);
    },
  },
];
