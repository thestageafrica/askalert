import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club staff roles: who edits, who only looks, and what finance sees';

const [SUPER, OPS, SUPPORT, READ, FIN] = club.STAFF_ROLES;
const ALL_BUT_FINANCE = [SUPER, OPS, SUPPORT, READ];

export const tests = [
  {
    name: 'every staff function lets in exactly the roles it should, and no member',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const m = await club.makeBatch(ctx);
      const people = {};
      for (const role of club.STAFF_ROLES) people[role] = await club.staff(ctx, role);
      const member = await club.buyer(ctx);
      const none = '00000000-0000-4000-8000-000000000000';
      const matrix = [
        ["select public.admin_save_club_product($1, '{}') as r", [m.productId], [SUPER, OPS]],
        ["select public.admin_save_club_batch($1, '{}') as r", [m.batchId], [SUPER, OPS]],
        ["select public.admin_save_club_batch($1, '{\"fx_buffer_pct\": 5}') as r", [m.batchId], [SUPER]],
        ['select public.admin_publish_club_batch($1, true) as r', [m.batchId], [SUPER, OPS]],
        ["select public.admin_duplicate_club('batch', $1) as r", [m.batchId], [SUPER, OPS]],
        ['select public.admin_save_club_price_claim($1, null, null, null, null) as r', [m.productId], [SUPER]],
        ["select public.admin_arrange_club_images('product', $1, '[]') as r", [m.productId], [SUPER, OPS]],
        ['select public.admin_club_preview($1) as r', [m.batchId], ALL_BUT_FINANCE],
        ['select public.admin_club_editor($1) as r', [m.productId], ALL_BUT_FINANCE],
        ['select public.admin_club_reviews() as r', [], ALL_BUT_FINANCE],
        ["select public.admin_club_list('members') as r", [], ALL_BUT_FINANCE],
        ["select public.admin_club_list('orders') as r", [], club.STAFF_ROLES],
        ['select public.admin_list_club_batches() as r', [], club.STAFF_ROLES],
        ['select public.admin_club_batch_money($1) as r', [m.batchId], [SUPER, FIN]],
        ["select public.admin_club_image_decide($1, 'approve') as r", [none], [SUPER, OPS]],
        ["select public.admin_club_reviews($1, true, 'a reason') as r", [none], [SUPER, OPS]],
      ];
      for (const [sql, params, allowed] of matrix) {
        for (const role of club.STAFF_ROLES) {
          const no = /permission_denied/.test((await club.refusedFor(ctx, people[role], sql, params)) ?? '');
          assert.equal(!no, allowed.includes(role), `${role}: ${sql}`);
        }
        assert.match((await club.refusedFor(ctx, member, sql, params)) ?? 'allowed', /permission_denied/, sql);
      }
    },
  },
  {
    name: 'operations and support see the price members pay but no cost; finance gets no shop pages',
    async run(ctx) {
      const list = async (role) => club.one(ctx, await club.staff(ctx, role), 'select public.admin_list_club_batches() as r', []);
      const ops = await list(OPS);
      assert.ok(ops.batches[0].unit_total_minor > 0 && ops.products.length > 0);
      assert.doesNotMatch(JSON.stringify([ops, await list(SUPPORT)]), /usd_cents|rate_kobo|buffer|supplier_id|fee_minor/);
      const fin = await list(FIN);
      assert.deepEqual([fin.products, fin.suppliers, Boolean(fin.batches[0].cost)], [[], [], true]);
      const made = await club.makeBatch(ctx);
      const page = await club.one(ctx, await club.staff(ctx, OPS), 'select public.admin_club_editor($1) as r', [made.productId]);
      assert.deepEqual([page.claim, 'supplier_id' in page.product], [null, false]);
    },
  },
  {
    name: 'publish, unpublish and duplicate are recorded; a copy is a draft without dates',
    async run(ctx) {
      const made = await club.makeBatch(ctx);
      const ops = await club.staff(ctx, OPS);
      const act = (sql, params) => club.one(ctx, ops, sql, params);
      await act("select public.admin_save_club_batch($1, '{\"delivery_from\": \"2027-01-05\"}') as r", [made.batchId]);
      const copy = await act("select public.admin_duplicate_club('batch', $1) as r", [made.batchId]);
      const row = await club.row(ctx, 'club_batches', copy);
      assert.deepEqual([row.state, row.delivery_from, row.price.unit_total_minor], ['DRAFT', null, (await club.row(ctx, 'club_batches', made.batchId)).price.unit_total_minor]);
      await act('select public.admin_publish_club_batch($1, true) as r', [copy]);
      assert.equal((await club.row(ctx, 'club_batches', copy)).state, 'INTEREST');
      await act('select public.admin_publish_club_batch($1, false) as r', [copy]);
      const log = await ctx.admin.query("select action from public.audit_log where record_id = $1 and action like 'club%' order by created_at", [copy]);
      assert.deepEqual(log.rows.map((r) => r.action), ['club_duplicated', 'club_batch_published', 'club_batch_unpublished']);
      const second = await act("select public.admin_duplicate_club('product', $1) as r", [made.productId]);
      assert.deepEqual([(await club.row(ctx, 'club_products', second)).published, (await club.row(ctx, 'club_products', second)).name], [false, 'Copy of Scenario lamp']);
      const early = await act("select public.admin_duplicate_club('batch', $1) as r", [made.batchId]);
      await ctx.admin.query('update public.club_products set published = false where id = $1', [made.productId]);
      await assert.rejects(() => act('select public.admin_publish_club_batch($1, true) as r', [early]), /product_not_published/);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
