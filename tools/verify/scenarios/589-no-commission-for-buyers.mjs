/** Scenario 589: no figure that shows AskAlert's commission reaches a buyer, from a function or straight from a table (migration 501). */
import assert from 'node:assert/strict';
import { dispute, partsJob, partsOff, resolve, row, rpc, staff, startWork } from '../p44-fixtures.mjs';

export const title = 'The commission never reaches a buyer';

const SECRET = /commission|vendor_amount|vendor_share|vendor_gross|platform_share|insp_fee_platform|insp_platform|rates_snapshot|min_commission/;
/** Every key anywhere in an answer. */
const keys = (v) => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [...(Array.isArray(v) ? [] : [k]), ...keys(x)]) : []);
const clean = (what, v) => assert.deepEqual(keys(v).filter((k) => SECRET.test(k)), [], what);
const read = (ctx, who, sql, params = []) => ctx.as(who ? { role: 'authenticated', sub: who.userId ?? who } : { role: 'anon' }, async (c) => (await c.query(sql, params)).rows);
/** The two older functions are closed to signed-in people. Opened here for one call, and closed again with it. */
async function asIfOpen(ctx, who, fn, id) {
  await ctx.admin.query(`grant execute on function public.${fn}(uuid) to authenticated`);
  try { return await rpc(ctx, who, `select public.${fn}($1) as r`, [id]); } finally { await ctx.admin.query(`revoke execute on function public.${fn}(uuid) from authenticated`); }
}

export const setup = async (ctx) => ({ x: await partsJob(ctx, { start: 40 }) });
export const tests = [
  {
    name: 'the two older invoice functions give a buyer no commission; staff get it, and the vendor on the receipt',
    async run(ctx) {
      const { x } = ctx;
      const id = x.payment.payment_id;
      const boss = await staff(ctx, 'admin_super');
      for (const fn of ['get_buyer_invoice', 'get_payment_receipt_full']) {
        await assert.rejects(rpc(ctx, x.buyer, `select public.${fn}($1) as r`, [id]), /permission denied/, 'not open to signed-in people');
        const mine = await asIfOpen(ctx, x.buyer, fn, id);
        assert.ok(keys(mine).length > 8);
        clean(fn, mine);
      }
      assert.ok((await asIfOpen(ctx, boss, 'get_buyer_invoice', id)).rates_snapshot.commission_pct !== undefined);
      const p = await row(ctx, 'select commission_minor, vendor_amount_minor from public.payments where id = $1', [id]);
      for (const who of [boss, x.vendor]) {
        const r = await asIfOpen(ctx, who, 'get_payment_receipt_full', id);
        assert.deepEqual([r.commission_minor, r.vendor_amount_minor], [p.commission_minor, p.vendor_amount_minor]);
      }
    },
  },
  {
    name: 'a buyer cannot read it from a table either, and still reads the rest of their own row',
    async run(ctx) {
      const { x } = ctx;
      for (const [table, column] of [['payments', 'commission_minor'], ['payments', 'commission_pct_snapshot'], ['payments', 'vendor_amount_minor'], ['payments', 'rates_snapshot'], ['payments', 'breakdown_snapshot'], ['payments', 'split'],
        ['refunds', 'rates_snapshot'], ['inspection_bookings', 'commission_pct'], ['inspection_bookings', 'split'], ['services', 'platform_share_pct_of_inspection'], ['catalog_service_rules', 'insp_platform_share_pct'], ['category_versions', 'commission_pct_private']]) {
        await assert.rejects(read(ctx, x.buyer, `select ${column} from public.${table}`), /permission denied/, `${table}.${column}`);
      }
      await assert.rejects(read(ctx, null, 'select platform_share_min_minor from public.services'), /permission denied/, 'a visitor');
      assert.equal((await read(ctx, x.buyer, 'select id, meta, amount_minor, status from public.payments where id = $1', [x.payment.payment_id])).length, 1);
      assert.ok((await read(ctx, x.vendor, 'select id from public.payments where id = $1', [x.payment.payment_id])).length === 1);
      assert.ok((await read(ctx, null, 'select id, name from public.services')).length >= 0);
      await read(ctx, x.vendor, 'select category_slug, service_slug, presence_checks from public.catalog_service_rules');
    },
  },
  {
    name: 'no table row a buyer can see has such a column or key, whatever is added later',
    async run(ctx) {
      const { x } = ctx;
      await startWork(ctx, x);
      await resolve(ctx, x.ops, await dispute(ctx, x), 'refund_partial', { amount: 500000 });
      const cols = (await ctx.admin.query(`select c.relname as t, array_agg(a.attname::text) as cols from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p') and has_column_privilege('authenticated', c.oid, a.attnum, 'select') group by 1`)).rows;
      const found = [];
      let rows = 0;
      for (const { t, cols: list } of cols) {
        const seen = await read(ctx, x.buyer, `select ${list.map((c) => `"${c}"`).join(', ')} from public."${t}" limit 50`).catch((e) => { if (/permission denied/.test(e.message)) return []; throw e; });
        rows += seen.length;
        if (t === 'category_versions') {
          assert.ok(seen.length > 0 && seen.every((v) => v.config.commission_pct === 0), 'the public category settings show no rate');
          continue;
        }
        for (const k of new Set(seen.flatMap(keys))) if (SECRET.test(k)) found.push(`${t}.${k}`);
      }
      assert.ok(rows > 5, 'the buyer sees their own rows');
      assert.deepEqual(found, []);
    },
  },
  {
    name: 'nor do the functions behind the buyer screens',
    async run(ctx) {
      const { x } = ctx;
      const id = x.payment.payment_id;
      const calls = {
        invoice: ['get_payment_invoice($1)', [id]], request: ['buyer_get_request($1)', [x.requestId]], requests: ['buyer_list_requests()', []], parts: ['booking_payout_parts($1)', [x.bookingId]],
        summary: ['booking_closure_summary($1)', [x.bookingId]], timeline: ['buyer_list_request_timeline($1)', [x.requestId]], notices: ["notification_list('buyer', 50, 0)", []], talks: ['negotiation_list_for_request($1)', [x.requestId]],
      };
      for (const [name, [sql, params]] of Object.entries(calls)) {
        const rows = await read(ctx, x.buyer, `select to_jsonb(r) as r from public.${sql} r`, params);
        clean(name, rows.map((q) => q.r));
      }
      await partsOff(ctx);
    },
  },
];
