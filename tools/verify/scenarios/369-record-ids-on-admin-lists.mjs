import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { addQuote, call, choose, clearTestCatalog, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'Buyer and vendor IDs on the admin lists, and the Users search by record ID';

export async function setup({ admin }) {
  await clearTestCatalog(admin);
  return {};
}

const one = async (ctx, who, sql, params = []) => (await call(ctx.as, who, sql, params)).rows[0]?.r;
const sql = (kind, end) => readFileSync(new URL(`../../../supabase/${kind}/20261211000308_record_ids_on_admin_lists${end}`, import.meta.url), 'utf8');
const found = async (ctx, staff, query) => (await call(ctx.as, staff, 'select user_id from public.admin_list_users($1)', [query])).rows.map((r) => r.user_id);

export const tests = [
  {
    name: 'payment rows carry both ids, the Users search finds BY-, VN-, BK- and VS- codes, and a rollback removes both',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const world = await makeWorld(ctx);
      const quote = await addQuote(ctx, world, { type: 'fixed', amount: 1500000 });
      const { bookingId } = await choose(ctx, world, quote);
      const made = await one(ctx, world.buyer, "select public.create_booking_payment($1, 'service_payment', null) as r", [bookingId]);
      const b = (await ctx.admin.query(
        'select b.public_code, b.vendor_user_id, b.vendor_profile_id, v.public_code as vendor_code from public.bookings b join public.vendor_profiles v on v.id = b.vendor_profile_id where b.id = $1',
        [bookingId],
      )).rows[0];
      const buyerCode = (await ctx.admin.query('select public_code from public.profiles where id = $1', [world.buyer])).rows[0].public_code;
      const visit = (await ctx.admin.query(
        "insert into public.inspection_bookings (buyer_user_id, vendor_profile_id, service_slug, fee_minor) values ($1, $2, 's', 500000) returning public_code",
        [world.buyer, b.vendor_profile_id],
      )).rows[0].public_code;

      const rows = (await one(ctx, sup, 'select public.admin_search_payments($1) as r', [made.payment_id])).rows;
      assert.deepEqual([rows[0].buyer_user_id, rows[0].vendor_profile_id], [world.buyer, b.vendor_profile_id]);

      for (const [code, who] of [[buyerCode, [world.buyer]], [b.vendor_code, [b.vendor_user_id]], [b.public_code, [world.buyer, b.vendor_user_id]], [visit, [world.buyer, b.vendor_user_id]]]) {
        const ids = await found(ctx, sup, code.toLowerCase());
        assert.deepEqual([...ids].sort(), [...who].sort(), code);
      }
      await ctx.admin.query("insert into public.payouts (vendor_profile_id, payment_id, amount_minor, status) values ($1, $2, 100000, 'pending')", [b.vendor_profile_id, made.payment_id]);
      await ctx.admin.query("insert into public.visit_cases (booking_id, reason) select $1, (regexp_match(pg_get_constraintdef(oid), '''([a-z_]+)'''))[1] from pg_constraint where conrelid = 'public.visit_cases'::regclass and pg_get_constraintdef(oid) like '%reason%' limit 1", [bookingId]);
      await ctx.admin.query(
        "insert into public.vendor_bank_checks (vendor_profile_id, bank_code, bank_name, account_last4, resolved_name, name_match, status) values ($1, '044', 'Bank', '1234', 'Name', 'review', 'pending_review')",
        [b.vendor_profile_id],
      );
      const queue = (await one(ctx, sup, "select public.admin_list_release_queue('all') as r")).rows;
      assert.equal(queue.find((r) => r.booking_id === bookingId || r.payment_id === made.payment_id).vendor_profile_id, b.vendor_profile_id);
      const cases = await one(ctx, sup, "select public.admin_list_visit_cases('open') as r");
      const mine = cases.find((c) => c.booking_id === bookingId);
      assert.deepEqual([mine.buyer_user_id, mine.vendor_profile_id], [world.buyer, b.vendor_profile_id]);
      const banks = await one(ctx, sup, "select public.admin_list_bank_reviews('pending_review') as r");
      assert.ok(banks.some((r) => r.vendor_profile_id === b.vendor_profile_id));

      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.deepEqual(await found(ctx, sup, visit), []);
      assert.equal((await one(ctx, sup, 'select public.admin_search_payments($1) as r', [made.payment_id])).rows[0].buyer_user_id, undefined);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal((await found(ctx, sup, visit)).length, 2);
    },
  },
];
