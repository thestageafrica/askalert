import assert from 'node:assert/strict';
import { asAnon, asUser, newUser, staffUser } from '../p24x-fixtures.mjs';

export const title = 'Lockdown: tables a visitor or another signed-in user could read or write';

const DENIED = /permission denied|row-level security/;

export const tests = [
  {
    name: 'anon holds no write on any table, and no browser role can truncate',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select c.relname,
                has_any_column_privilege('anon', c.oid, 'INSERT') or has_any_column_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE') as anon_writes,
                has_table_privilege('anon', c.oid, 'TRUNCATE') or has_table_privilege('authenticated', c.oid, 'TRUNCATE') as truncates
           from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v')`,
      );
      assert.deepEqual(rows.filter((r) => r.anon_writes || r.truncates).map((r) => r.relname).slice(0, 8), []);
    },
  },
  {
    name: 'settings and database sizes are not public; staff still read settings',
    async run({ admin, as }) {
      const [user, staff] = [await newUser(admin), await staffUser(admin)];
      for (const table of ['app_settings', 'db_size_snapshots']) {
        for (const run of [(q) => asAnon(as, q), (q) => asUser(as, user, q)]) {
          const rows = await run(`select 1 from public.${table}`).then((r) => r.rowCount, (e) => (assert.match(e.message, DENIED), 0));
          assert.equal(rows, 0, `${table} readable`);
        }
      }
      assert.ok((await asUser(as, staff, 'select 1 from public.app_settings')).rowCount > 0);
    },
  },
  {
    name: 'a signed-in user cannot write money rows directly or mark their own phone verified, and can still rename themselves',
    async run({ admin, as }) {
      const user = await newUser(admin);
      for (const sql of [
        'update public.inspection_bookings set fee_paid_at = now()',
        "update public.offers set amount_minor = 1",
        'update public.requests set budget_max_minor = 1',
        'insert into public.reviews default values',
        'update public.profiles set phone_verified_at = now() where id = auth.uid()',
        "update public.profiles set staff_avatar_url = 'x' where id = auth.uid()",
      ]) {
        await assert.rejects(asUser(as, user, sql), /permission denied/, sql);
      }
      assert.equal((await asUser(as, user, "update public.profiles set display_name = 'New' where id = auth.uid()")).rowCount, 1);
    },
  },
];
