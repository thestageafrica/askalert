import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, release, setSwitch } from '../p35-fixtures.mjs';

export const title = 'Staff notes on a payout are not selectable; nothing closed by the lockdown is open again';

const NOTES = ['release_note', 'review_note', 'manual_reason'];
const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

/** What migrations 189 to 193 closed, per role, read from the migrations themselves. */
function lockdownClosed() {
  const closed = { anon: new Set(), authenticated: new Set() };
  for (const file of readdirSync(new URL('../../../supabase/migrations/', import.meta.url)).filter((f) => /^202612110001(89|9[0-3])_/.test(f)).sort()) {
    const sql = source(`supabase/migrations/${file}`);
    const names = (re) => [...(sql.match(re)?.[1] ?? '').matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
    const signed = new Set(names(/v_signed_in constant text\[\] := array\[([\s\S]*?)\]::text\[\]/));
    const anon = new Set(names(/v_anon constant text\[\] := array\[([\s\S]*?)\]::text\[\]/));
    for (const name of names(/p\.proname = any\(array\[([\s\S]*?)\]::text\[\]\)/)) {
      closed.authenticated[signed.has(name) ? 'delete' : 'add'](name);
      closed.anon[anon.has(name) ? 'delete' : 'add'](name);
    }
  }
  return closed;
}

/** Closed functions a role can run today, and kept-back older versions (name_preNNN) it can run. */
async function reopened(ctx) {
  const closed = lockdownClosed();
  const found = [];
  for (const role of ['anon', 'authenticated']) {
    const { rows } = await ctx.admin.query(
      `select p.oid::regprocedure::text as sig from pg_proc p
        where p.pronamespace = 'public'::regnamespace and (p.proname = any($1) or p.proname ~ '_pre[0-9]+$')
          and has_function_privilege($2, p.oid, 'execute') order by 1`,
      [[...closed[role]], role]);
    found.push(...rows.map((r) => `${role}: ${r.sig}`));
  }
  return { found, checked: { anon: closed.anon.size, authenticated: closed.authenticated.size } };
}

export const tests = [
  {
    name: 'a vendor cannot select the three notes and still reads date, reference and fee override; admins read the notes',
    async run(ctx) {
      await ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
      await setSwitch(ctx, false);
      const x = await job(ctx);
      const sup = { userId: (await createAdmin(ctx.admin, 'admin_super')).userId };
      await release(ctx, x);
      await one(ctx, sup, 'select public.admin_mark_payout_paid_manually($1, $2, $3, 100, $4) as r',
        [x.payoutId, 'NOTE-manual from the company account', 'TRF-353', 'agreed with vendor']);
      await ctx.admin.query("update public.payouts set review_note = 'NOTE-review' where id = $1", [x.payoutId]);

      for (const column of NOTES) {
        await assert.rejects(() => call(ctx.as, x.vendor, `select ${column} from public.payouts`), /permission denied/, column);
        await assert.rejects(() => call(ctx.as, x.vendor, `select id from public.payouts where ${column} is not null`), /permission denied/, column);
      }
      const own = (await call(ctx.as, x.vendor,
        'select paid_at, manual_reference, fee_override_minor from public.payouts where id = $1', [x.payoutId])).rows[0];
      assert.ok(own.paid_at);
      // The fee override reason went the same way in migration 292 (scenario 354).
      assert.deepEqual([own.manual_reference, own.fee_override_minor], ['TRF-353', 100]);

      const notes = (await one(ctx, sup, 'select public.admin_payout_staff($1::uuid[]) as r', [[x.payoutId]]))[x.payoutId];
      assert.deepEqual([notes.release_note, notes.review_note, notes.manual_reason], ['test', 'NOTE-review', 'NOTE-manual from the company account']);
      assert.equal(notes.handled_by, sup.userId);
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.admin_payout_staff($1::uuid[])', [[x.payoutId]]), /permission_denied/);
      assert.equal((await call(ctx.as, x.vendor, 'select 1 from public.audit_log where record_id = $1', [x.payoutId]).catch(() => ({ rows: [] }))).rows.length, 0);

      const mine = await one(ctx, x.vendor, 'select public.vendor_list_earnings() as r', []);
      const bookings = await one(ctx, x.vendor, 'select public.vendor_list_bookings() as r', []);
      const row = mine.find((r) => r.id === x.payoutId);
      assert.deepEqual([row.bank_reference, row.fee_adjusted], ['TRF-353', true]);
      // The CSV download is built from these rows alone, on the device, and reads no table.
      assert.doesNotMatch(source('apps/web/src/lib/vendor/earnings-view.ts'), /supabase|\.rpc\(/i);
      assert.doesNotMatch(JSON.stringify([mine, bookings]), /NOTE-/);
    },
  },
  {
    name: 'grant audit: nothing the lockdown closed can be run again, and the audit does notice when something can',
    async run(ctx) {
      const audit = await reopened(ctx);
      assert.ok(audit.checked.authenticated > 150 && audit.checked.anon > 500, JSON.stringify(audit.checked));
      assert.deepEqual(audit.found, []);
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query('grant execute on function public.get_vendor_payout_detail(uuid) to authenticated');
        assert.deepEqual((await reopened(ctx)).found, ['authenticated: get_vendor_payout_detail(uuid)']);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  {
    name: 'the rollback of 291 runs and the migration applies again',
    async run(ctx) {
      const can = async () => (await dbRow(ctx, "select has_column_privilege('authenticated', 'public.payouts', 'manual_reason', 'select') as y", [])).y;
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('supabase/rollbacks/20261211000291_payout_staff_notes.down.sql'));
        assert.equal(await can(), true);
        await ctx.admin.query(source('supabase/migrations/20261211000291_payout_staff_notes.sql'));
        assert.equal(await can(), false);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  cleanup,
];
