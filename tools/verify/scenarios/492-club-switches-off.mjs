import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club: every switch starts off, and off means nothing happens';

export const tests = [
  {
    name: 'with the club off, no member function answers and no picture opens',
    async run(ctx) {
      const rows = (await ctx.admin.query("select key, enabled from public.feature_switches where key like 'club%' order by key")).rows;
      assert.deepEqual(rows.map((r) => r.key), ['club_dollar_payments', 'club_enabled', 'club_payments', 'club_savings_claims', 'club_uncollected_policy', 'club_whatsapp_join']);
      // Joining by code is on from the start, but does nothing until the club itself is.
      assert.deepEqual(rows.filter((r) => r.enabled).map((r) => r.key), ['club_whatsapp_join']);
      await club.scannerOn(ctx);
      const made = await club.makeBatch(ctx);
      const pic = await club.picture(ctx, made.sup, 'product', made.productId);
      const me = await club.buyer(ctx);
      const id = '00000000-0000-4000-8000-000000000000';
      for (const [sql, params] of [
        ['select public.club_item($1) as r', [made.batchId]], ['select public.club_list_open() as r', []], ['select public.club_my_orders() as r', []],
        ['select public.club_my_requests() as r', []], ["select public.club_request_product('Fan', '', 1) as r", []], ['select public.club_wish($1, true) as r', [made.productId]],
        ['select public.club_product_reviews($1) as r', [made.productId]], ["select public.club_save_review($1, 5, '') as r", [id]], ['select public.club_dollar_quote($1) as r', [id]],
        ['select public.club_choose_dollars($1, true) as r', [id]], ["select public.club_checkout($1, 1, 'preorder-v1') as r", [made.batchId]],
        ["select public.club_join_code_start('import', 'club_group_v1', $1) as r", [id]], ["select public.my_club_group('import') as r", []],
      ]) assert.match((await club.refusedFor(ctx, me, sql, params)) ?? 'allowed', /club_off/, sql);
      assert.equal(await club.opens(ctx, me, pic.path), false);
      assert.deepEqual(await club.one(ctx, me, 'select public.my_club_access() as r', []), { import: false, export: false });
    },
  },
  {
    name: 'with payments off, a member can look and show interest but not order',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const made = await club.makeBatch(ctx);
      const me = await club.buyer(ctx);
      await club.interest(ctx, me, made.batchId);
      await ctx.admin.query("update public.club_batches set state = 'PAYMENT_OPEN', window_opened_at = now(), window_ends_at = now() + interval '1 day' where id = $1", [made.batchId]);
      await assert.rejects(() => club.checkout(ctx, me, made.batchId), /payments_closed/);
      await club.clubOff(ctx);
    },
  },
  {
    name: 'signed out, only the two public reads can be run, and they give nothing while the switches are off',
    async run(ctx) {
      const open = await ctx.admin.query(`select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname ~ 'club' and has_function_privilege('anon', p.oid, 'execute')`);
      assert.deepEqual(open.rows.map((r) => r.f).sort(), ['club_public(text)', 'club_public_file(text)']);
      const { rows } = await ctx.as({ role: 'anon' }, (c) => c.query("select public.club_public('import') as i, public.club_public('export') as e, public.club_public_file('product/x.jpg') as f"));
      assert.deepEqual([rows[0].i.items, rows[0].i.page, rows[0].e.items, rows[0].e.page, rows[0].f], [[], false, [], false, false]);
    },
  },
  cleanup,
];
