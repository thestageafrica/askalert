/** Scenario 598: the unmet-demand board, recruiting tasks, and the second try when a vendor is approved (migration 511). */
import assert from 'node:assert/strict';
import { createVendor, setLocked } from '../helpers.mjs';
import { makeWorld } from '../p13x-fixtures.mjs';
import { row, rpc, staff } from '../p44-fixtures.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Unmet demand: a board with budget bands, tasks where vendors are missing, and waiting requests tried again for a new vendor';
const on = (ctx, key, enabled = true) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, enabled]);
const run = (ctx) => ctx.admin.query('select public.supply_demand_run() as r').then((r) => r.rows[0].r);
const age = (ctx, id, hours) => setLocked(ctx.admin, `update public.requests set created_at = now() - interval '${hours} hours' where id = $1`, [id]);
const lead = (ctx, id, vendor) => row(ctx, 'select payload::text as p from public.vendor_leads where request_id = $1 and vendor_profile_id = $2', [id, vendor.profileId]);
const place = async (ctx, vendor, w) => setLocked(ctx.admin, "update public.vendor_profiles set category_slugs = array[$2], area_slugs = array['lagos:lekki'], onboarding_data = $3 where id = $1",
  [vendor.profileId, w.cat, JSON.stringify({ serviceSlugsByCategory: { [w.cat]: [w.svc] } })]);
const approve = (ctx, v) => setLocked(ctx.admin, "update public.vendor_profiles set status = 'approved' where id = $1", [v.profileId]);

export const tests = [
  {
    name: 'The board shows who waits, for how long, and a budget band, never the figure. Finance and visitors cannot open it',
    async run(ctx) {
      const w = await makeWorld(ctx, { budgetMax: 6123400 });
      await age(ctx, w.created.request_id, 30);
      const board = await rpc(ctx, await staff(ctx, 'admin_support'), 'select public.admin_demand_board(4, $1) as r', [w.cat]);
      assert.equal(board.gate, 15);
      const r = board.rows[0];
      assert.deepEqual([r.waiting, r.service, r.area, r.approved, r.bands], [1, w.svc, 'lagos:lekki', 0, { '50k_200k': 1 }]);
      assert.ok(r.oldest_hours >= 29);
      assert.ok(!JSON.stringify(board).includes('6123400'));
      await assert.rejects(rpc(ctx, await staff(ctx, 'admin_finance'), 'select public.admin_demand_board() as r'), /permission_denied/);
      await assert.rejects(rpc(ctx, { userId: w.buyer }, 'select public.admin_demand_board() as r'), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_demand_board()')), /permission denied/);
    },
  },
  {
    name: 'A task opens once after the wait, only below the gate and only with the switch on, and closes when nobody waits',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const ops = await staff(ctx, 'admin_operations');
      const task = () => row(ctx, 'select id, status, waiting, vendors, closed_reason from public.recruit_tasks where category_slug = $1 order by opened_at desc limit 1', [w.cat]);
      await age(ctx, w.created.request_id, 30);
      await run(ctx);
      assert.equal(await task(), undefined);
      await on(ctx, 'recruit_tasks_enabled');
      await ctx.admin.query("update public.price_settings set value_minor = 48 where key = 'recruit_task_wait_hours'");
      await run(ctx);
      assert.equal(await task(), undefined);
      await ctx.admin.query("update public.price_settings set value_minor = 24 where key = 'recruit_task_wait_hours'");
      await run(ctx);
      await run(ctx);
      const t = await task();
      assert.deepEqual([t.status, t.waiting, t.vendors], ['open', 1, 0]);
      await assert.rejects(rpc(ctx, await staff(ctx, 'admin_support'), "select public.admin_act_recruit_task($1, 'take') as r", [t.id]), /permission_denied/);
      const waiting = async () => (await rpc(ctx, ops, 'select public.admin_menu_counts() as r')).waiting['/supply'];
      const before = await waiting();
      await rpc(ctx, ops, "select public.admin_act_recruit_task($1, 'take') as r", [t.id]);
      assert.equal(await waiting(), before - 1);
      await assert.rejects(rpc(ctx, ops, "select public.admin_act_recruit_task($1, 'close', '') as r", [t.id]), /reason_required/);
      await setLocked(ctx.admin, "update public.requests set status = 'cancelled' where id = $1", [w.created.request_id]);
      await run(ctx);
      assert.deepEqual([(await task()).status, (await task()).closed_reason], ['closed', 'nobody_waiting']);
      await on(ctx, 'recruit_tasks_enabled', false);
    },
  },
  {
    name: 'When a vendor is approved the waiting request is sent to them, the buyer is told, the gap closes, and no budget goes along',
    async run(ctx) {
      const w = await makeWorld(ctx, { budgetMax: 6123400 });
      const id = w.created.request_id;
      await age(ctx, id, 30);
      await on(ctx, 'recruit_tasks_enabled');
      await run(ctx);
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'pending_review' });
      const wrong = await createVendor(ctx.admin, ctx.as, { status: 'pending_review' });
      await place(ctx, vendor, w);
      await place(ctx, wrong, { ...w, svc: 'something-else' });
      await approve(ctx, vendor);
      await approve(ctx, wrong);
      await run(ctx);
      assert.equal(await lead(ctx, id, vendor), undefined, 'nothing while the switch is off');
      await on(ctx, 'demand_rematch_enabled');
      const told = () => row(ctx, "select count(*)::int as n from public.notifications where user_id = $1 and data ->> 'milestone' = 'vendors_contacted'", [w.buyer]);
      const before = (await told()).n;
      await run(ctx);
      const sent = await lead(ctx, id, vendor);
      assert.ok(sent && !/6123400|4000000|budget/i.test(sent.p));
      assert.equal(await lead(ctx, id, wrong), undefined, 'a vendor who does another service is not asked');
      assert.ok((await told()).n > before);
      assert.equal((await row(ctx, 'select closed_reason from public.recruit_tasks where category_slug = $1', [w.cat])).closed_reason, 'vendor_approved');
      await run(ctx);
      assert.equal((await row(ctx, "select count(*)::int as n from public.recruit_tasks where category_slug = $1 and status = 'open'", [w.cat])).n, 0, 'the task does not open again straight away');
      assert.equal((await row(ctx, 'select lifecycle::text as l from public.requests where id = $1', [id])).l, 'OUTREACH');
      await on(ctx, 'demand_rematch_enabled', false);
      await on(ctx, 'recruit_tasks_enabled', false);
    },
  },
];
