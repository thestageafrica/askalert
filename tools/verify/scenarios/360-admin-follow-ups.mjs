import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { addQuote, call, choose, makeWorld } from '../p13x-fixtures.mjs';
import { ACTIONS } from '../../../apps/admin/src/lib/permissions.ts';

export const title = 'Admin follow-ups: every hidden button matches the server, readable IDs, payment links and refund wording';

const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const ROLES = { super_admin: 'admin_super', operations: 'admin_operations', finance: 'admin_finance', support: 'admin_support', read_only: 'admin_readonly' };
const REFUSAL = /permission_denied|not_authori[sz]ed|forbidden|admin_only|not_admin|only super admins|read_only/i;

// Arguments for the few functions that look at their input before they look at the caller.
const ARGS = {
  admin_review_vendor: ['gen_random_uuid()', "'request_info'", "'role test reason'"],
  // With a reply. Without one the server lets a read-only admin take a chat over (reported, not changed).
  admin_whatsapp_takeover: ['gen_random_uuid()', 'true', "'role test reply'"],
  admin_set_push_events_enabled: ['true', "'role test reason'"],
  admin_set_quiet_hours_switch: ["'whatsapp'", 'true', "'role test reason'"],
  admin_set_staged_wording: ['true', "'role test reason'"],
  admin_set_wa_vendor_template_approved: ['true', "'role test reason'"],
  support_case_reply: ["'ticket'", 'gen_random_uuid()', "'role test reply'"],
};

/** True when the server refuses this caller. Whatever the call changes is rolled back. */
async function refused(ctx, who, sql) {
  const undo = new Error('undo');
  try {
    await ctx.as({ role: 'authenticated', sub: who.userId }, async (db) => {
      await db.query(sql);
      throw undo;
    });
  } catch (error) {
    if (error === undo) return false;
    // Asked for a new code: the role itself was accepted.
    if (/fresh_code_required/.test(error.message)) return false;
    return error.code === '42501' || REFUSAL.test(error.message);
  }
  return false;
}

async function statementFor(ctx, name) {
  const { rows } = await ctx.admin.query(
    `select p.pronargs - p.pronargdefaults as needed,
            array(select format_type(t, null) from unnest(p.proargtypes::oid[]) with ordinality a(t, n) order by n) as types
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1 order by p.pronargs desc limit 1`, [name]);
  assert.ok(rows[0], `no function ${name}`);
  const { needed, types } = rows[0];
  const given = ARGS[name] ?? [];
  const args = types.slice(0, Math.max(needed, given.length)).map((type, i) => given[i] ?? `null::${type}`);
  return `select public.${name}(${args.join(', ')})`;
}

export const tests = [
  {
    name: 'every button the screens offer by role is what the server allows',
    async run(ctx) {
      const staff = {};
      for (const [role, dbRole] of Object.entries(ROLES)) staff[role] = await createAdmin(ctx.admin, dbRole);
      const wrong = [];
      for (const [name, allowed] of Object.entries(ACTIONS)) {
        if (!name.startsWith('admin_') && !name.startsWith('support_') && !name.startsWith('whatsapp_')) continue;
        // Changing a shipment is for operations too; making a new one (no id) needs its costs, so it stays with super admin.
        const sql = name === 'admin_save_club_batch' ? "select public.admin_save_club_batch(gen_random_uuid(), '{}')" : await statementFor(ctx, name);
        for (const role of Object.keys(ROLES)) {
          const no = await refused(ctx, staff[role], sql);
          if (no === allowed.includes(role)) wrong.push(`${name}: ${role} is ${no ? 'refused' : 'allowed'} by the server`);
        }
      }
      assert.deepEqual(wrong, []);
    },
  },
  {
    name: 'every buyer, vendor, booking and visit has one permanent ID; search and links find payments by it',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const world = await makeWorld(ctx);
      const quote = await addQuote(ctx, world, { type: 'fixed', amount: 1500000 });
      const { bookingId } = await choose(ctx, world, quote);
      const made = await one(ctx, world.buyer, "select public.create_booking_payment($1, 'service_payment', null) as r", [bookingId]);

      const tables = { profiles: 'BY', vendor_profiles: 'VN', bookings: 'BK', inspection_bookings: 'VS' };
      for (const [table, prefix] of Object.entries(tables)) {
        const r = (await ctx.admin.query(
          `select count(*) filter (where public_code is null)::int as missing, count(*)::int as total,
                  count(distinct public_code)::int as distinct_codes, count(*) filter (where public_code !~ '^${prefix}-[0-9]{6,}$')::int as bad
             from public.${table}`)).rows[0];
        assert.deepEqual([r.missing, r.bad, r.distinct_codes], [0, 0, r.total], table);
      }

      const ids = (await ctx.admin.query('select buyer_user_id as buyer, vendor_profile_id as vendor from public.payments where id = $1', [made.payment_id])).rows[0];
      const codes = await one(ctx, sup, 'select public.admin_record_codes($1) as r', [[ids.buyer, ids.vendor, bookingId, randomUUID()]]);
      assert.equal(Object.keys(codes).length, 3);
      await ctx.admin.query("update public.bookings set public_code = 'BK-999999' where id = $1", [bookingId]);
      await assert.rejects(() => call(ctx.as, sup, 'select public.record_code($1)', [bookingId]), /permission denied/, 'the inner lookup is not callable');
      assert.deepEqual(await one(ctx, sup, 'select public.admin_record_codes($1) as r', [[bookingId]]), { [bookingId]: codes[bookingId] }, 'the ID never changes');

      for (const id of [ids.buyer, ids.vendor, bookingId]) {
        const found = await one(ctx, sup, 'select public.admin_search_payments($1) as r', [codes[id].toLowerCase()]);
        assert.ok(found.rows.some((r) => r.id === made.payment_id), codes[id]);
      }
      const listed = await one(ctx, sup, 'select public.admin_list_bookings(null, $1) as r', [codes[bookingId]]);
      assert.deepEqual(listed.rows.map((r) => r.id), [bookingId]);
      const paymentPage = await one(ctx, sup, 'select public.admin_payment_page($1) as r', [made.payment_id]);
      assert.equal(paymentPage.people.booking.code, codes[bookingId]);
      assert.equal(paymentPage.people.buyer.code, codes[ids.buyer]);
      assert.equal(paymentPage.people.vendor.code, codes[ids.vendor]);

      await assert.rejects(() => call(ctx.as, world.buyer, 'select public.admin_record_codes($1)', [[bookingId]]), /permission_denied/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (db) => db.query('select public.admin_record_codes($1)', [[bookingId]])), /permission denied/);
      for (const kind of ['refund', 'refund_attempt', 'booking', 'payout']) {
        await one(ctx, sup, 'select public.admin_payment_links($1, $2) as r', [kind, [randomUUID()]]);
      }
      const refund = (await ctx.admin.query(
        "insert into public.refunds (payment_id, amount_minor, kind, status, reason, reason_code) values ($1, 100, 'partial', 'pending', 'role test', 'other') returning id",
        [made.payment_id])).rows[0];
      const links = await one(ctx, sup, "select public.admin_payment_links('refund', $1) as r", [[refund.id]]);
      assert.equal(links[refund.id][0].id, made.payment_id);
      await ctx.admin.query('delete from public.refunds where id = $1', [refund.id]);
    },
  },
  {
    name: 'no buyer text says a refund was made before it is sent',
    async run(ctx) {
      const body = async (key) => (await ctx.admin.query('select body_tmpl from public.notification_templates where event_key = $1', [key])).rows[0].body_tmpl;
      assert.match(await body('payment.refund'), /has been sent/);
      for (const key of ['visit_resolved_refund_buyer', 'visit_resolved_part_buyer']) assert.match(await body(key), /being processed/);
      const reasons = (await ctx.admin.query("select pg_get_functiondef('public.booking_close_info(uuid)'::regprocedure) as d")).rows[0].d;
      assert.match(reasons, /approved a refund of the inspection fee/);
      assert.doesNotMatch(reasons, /and refunded/);
    },
  },
  {
    name: 'both migrations roll back and go on again, with no record left without an ID',
    async run(ctx) {
      const sql = (kind, name, end) => readFileSync(new URL(`../../../supabase/${kind}/${name}${end}`, import.meta.url), 'utf8');
      const names = ['20261211000297_readable_record_ids', '20261211000298_refund_wording_until_sent'];
      // Migration 299 wraps reads that 297 patches, so it comes off first and goes back on last.
      await ctx.admin.query(sql('rollbacks', '20261211000299_recorded_staff_reads', '.down.sql'));
      for (const name of [...names].reverse()) await ctx.admin.query(sql('rollbacks', name, '.down.sql'));
      assert.equal((await ctx.admin.query("select to_regprocedure('public.admin_record_codes(uuid[])') is null as gone")).rows[0].gone, true);
      for (const name of [...names, '20261211000299_recorded_staff_reads']) await ctx.admin.query(sql('migrations', name, '.sql'));
      for (const table of ['profiles', 'vendor_profiles', 'bookings', 'inspection_bookings']) {
        const r = await ctx.admin.query(`select count(*)::int as missing from public.${table} where public_code is null`);
        assert.equal(r.rows[0].missing, 0, table);
      }
    },
  },
];
