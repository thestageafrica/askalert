/** Scenario 611: the admin vendor list, summary, records and notes (migration 525). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { row, rpc } from '../p44-fixtures.mjs';
import { createAdmin, createVendor } from '../helpers.mjs';

export const title = 'Admin vendor pages: counts, search and filters, who sees what, records, notes with their author, and speed at 400 vendors';
export const ownDatabase = true;

const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000525_admin_vendor_desk${end}`, import.meta.url), 'utf8');
const desk = (ctx, who, filters = {}) => rpc(ctx, who, 'select public.admin_vendor_desk($1::jsonb) as r', [JSON.stringify(filters)]);
const summary = (ctx, who, id) => rpc(ctx, who, 'select public.admin_vendor_summary($1) as r', [id]);
const records = (ctx, who, id, kind, limit = 5) => rpc(ctx, who, 'select public.admin_vendor_records($1, $2, $3) as r', [id, kind, limit]);
const set = async (ctx, id, sql) => {
  await ctx.admin.query("select set_config('askalert.vendor_internal', 'on', false)");
  await ctx.admin.query(`update public.vendor_profiles set ${sql} where id = $1`, [id]);
  await ctx.admin.query("select set_config('askalert.vendor_internal', '', false)");
};
const ago = (days) => `timezone('utc', now()) - interval '${days} days'`;

export const setup = async (ctx) => {
  const staff = {};
  for (const role of ['super', 'operations', 'support', 'readonly', 'finance']) staff[role] = await createAdmin(ctx.admin, `admin_${role}`);
  const made = [];
  for (const [name, status, sql] of [
    ['Oldest Waiting', 'pending_review', `submitted_at = ${ago(9)}, review_requested_at = ${ago(9)}, identity_check_status = 'manual'`],
    ['Newer Waiting', 'pending_review', `submitted_at = ${ago(1)}, review_requested_at = ${ago(1)}`],
    ['Asked Back', 'needs_info', `submitted_at = ${ago(20)}, reviewed_at = ${ago(4)}`],
    ['Good 100% Works', 'approved', `submitted_at = ${ago(30)}`],
  ]) {
    const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
    await set(ctx, v.profileId, `business_name = '${name}', status = '${status}', ${sql}`);
    made.push(v);
  }
  return { staff, made };
};
const world = (ctx) => ctx.state ?? ctx.setup ?? ctx;

export const tests = [
  {
    name: 'the longest waiting come first, each status is counted, and a search or filter changes the counts with the list',
    async run(ctx) {
      const { staff, made } = world(ctx);
      const all = await desk(ctx, staff.operations);
      assert.deepEqual(all.rows.map((r) => r.name).slice(0, 4), ['Oldest Waiting', 'Newer Waiting', 'Asked Back', 'Good 100% Works']);
      // The setup renames all four while they are approved, so each one waits for a look.
      assert.deepEqual(all.counts, { all: 4, changed: 4, pending_review: 2, needs_info: 1, approved: 1, rejected: 0, suspended: 0 });
      assert.equal((await desk(ctx, staff.operations, { status: 'approved' })).rows.length, 1);
      const code = (await row(ctx, 'select public_code c, (select user_code from public.profiles p where p.id = v.user_id) u from public.vendor_profiles v where id = $1', [made[1].profileId]));
      for (const search of ['newer', code.c, code.u, code.u.toLowerCase().replaceAll('-', '')]) {
        assert.deepEqual((await desk(ctx, staff.support, { search })).rows.map((r) => r.name), ['Newer Waiting'], search);
      }
      assert.deepEqual((await desk(ctx, staff.support, { search: '100%' })).rows.map((r) => r.name), ['Good 100% Works']);
      assert.equal((await desk(ctx, staff.support, { search: 'a%s' })).total, 0);
      assert.deepEqual((await desk(ctx, staff.operations, { waiting_days: 7 })).counts.pending_review, 1);
      assert.equal((await desk(ctx, staff.operations, { identity: 'manual' })).total, 1);
      assert.deepEqual((await desk(ctx, staff.operations, { limit: 1, offset: 1 })).rows.map((r) => r.name), ['Newer Waiting']);
      const area = (await row(ctx, 'select area_slugs[1] a from public.vendor_profiles where id = $1', [made[0].profileId])).a;
      assert.ok((await desk(ctx, staff.operations, { area: `lagos:${area.replace(/^.*:/, '')}` })).total > 0, 'an area with or without its state');
      assert.equal((await desk(ctx, staff.operations, { area: 'lagos:nowhere' })).total, 0);
      assert.equal((await desk(ctx, staff.operations, { sort: 'name' })).rows[0].name, 'Asked Back');
    },
  },
  {
    name: 'each role sees only what it may: identity, files and notes are hidden from read only, money from all but the super admin, and others get nothing',
    async run(ctx) {
      const { staff, made } = world(ctx);
      const id = made[0].profileId;
      for (const role of ['super', 'operations', 'support']) {
        const s = await summary(ctx, staff[role], id);
        assert.equal(s.identity, 'manual', role);
        assert.ok(s.checks_needed >= 3 && s.checks_done === 0 && s.counts.files !== null, role);
        assert.equal('money' in s, role === 'super', role);
      }
      const low = await summary(ctx, staff.readonly, id);
      assert.deepEqual([low.identity, low.documents, low.checks_needed, low.counts.files, low.counts.notes, 'money' in low], [null, null, null, null, null, false]);
      const list = await desk(ctx, staff.readonly, { identity: 'manual' });
      assert.equal(list.total, 4, 'a filter on something hidden does nothing');
      assert.ok(list.rows.every((r) => r.identity === null && r.documents === null));
      for (const who of [staff.finance, made[0]]) {
        await assert.rejects(() => desk(ctx, who), /permission_denied/);
        await assert.rejects(() => summary(ctx, who, id), /permission_denied/);
      }
      await assert.rejects(() => records(ctx, staff.finance, id, 'leads'), /permission_denied/);
      assert.equal((await records(ctx, staff.finance, id, 'payments')).total, 0);
      await assert.rejects(() => records(ctx, staff.super, id, 'other'), /invalid_kind/);
      const open = (await ctx.admin.query(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('admin_vendor_desk', 'admin_vendor_summary', 'admin_vendor_records', 'admin_vendor_notes', 'admin_add_vendor_note', 'admin_vendor_line', 'vendor_documents_state') and has_function_privilege('anon', p.oid, 'execute')`)).rows;
      assert.deepEqual(open, []);
    },
  },
  {
    name: 'documents that run out are marked, and the filter finds them',
    async run(ctx) {
      const { staff, made } = world(ctx);
      const v = made[3];
      await ctx.admin.query("delete from public.vendor_documents where vendor_profile_id = $1", [v.profileId]);
      const add = (days, kind) => ctx.admin.query(`insert into public.vendor_documents (vendor_profile_id, owner_user_id, kind, file_name, mime, bytes, storage_path, status, expires_at) values ($1, $2::uuid, '${kind}', 'a.pdf', 'application/pdf', 10, $2::text || '/${kind}/' || gen_random_uuid()::text || '.pdf', 'clean', ${ago(-days)})`, [v.profileId, v.userId]);
      await add(10, 'government_id');
      assert.equal((await desk(ctx, staff.operations, { documents: 'expiring' })).rows[0].name, 'Good 100% Works');
      await add(-2, 'proof_of_address');
      assert.equal((await summary(ctx, staff.operations, v.profileId)).documents, 'expired');
    },
  },
  {
    name: 'a note keeps its author and time, is audited without its words, and the vendor and read only staff never see it',
    async run(ctx) {
      const { staff, made } = world(ctx);
      const id = made[0].profileId;
      await rpc(ctx, staff.support, 'select public.admin_add_vendor_note($1, $2) as r', [id, 'Called on Monday, will send a new photo.']);
      const seen = await rpc(ctx, staff.operations, 'select public.admin_vendor_notes($1) as r', [id]);
      assert.equal(seen.notes.length, 1);
      assert.ok(seen.notes[0].by && seen.notes[0].at && seen.notes[0].body.startsWith('Called'));
      assert.equal(seen.history[0].action, 'vendor_note_added');
      const log = await row(ctx, "select actor, payload::text p from public.audit_log where action = 'vendor_note_added' and record_id = $1", [id]);
      assert.equal(log.actor, staff.support.userId);
      assert.ok(!log.p.includes('Called'));
      for (const who of [staff.readonly, staff.finance, made[0]]) {
        await assert.rejects(() => rpc(ctx, who, 'select public.admin_vendor_notes($1) as r', [id]), /permission_denied/);
        await assert.rejects(() => rpc(ctx, who, "select public.admin_add_vendor_note($1, 'hello') as r", [id]), /permission_denied/);
      }
      await assert.rejects(() => rpc(ctx, staff.super, "select public.admin_add_vendor_note($1, ' ') as r", [id]), /note_invalid/);
      await assert.rejects(() => ctx.as({ role: 'authenticated', userId: made[0].userId }, (db) => db.query('select * from public.vendor_notes')), /permission denied/);
      assert.equal((await summary(ctx, staff.super, id)).counts.notes, 1);
    },
  },
  {
    name: 'a page of the list stays quick with 400 vendors, and one vendor’s jobs are found by index',
    async run(ctx) {
      const { staff } = world(ctx);
      await ctx.admin.query("select set_config('askalert.vendor_internal', 'on', false)");
      await ctx.admin.query(`with u as (insert into auth.users (id, email) select gen_random_uuid(), 'bulk' || n || '@example.test' from generate_series(1, 400) n returning id)
        insert into public.vendor_profiles (user_id, entity_type, display_name, status, submitted_at, category_slugs, area_slugs) select id, 'individual', 'Bulk', 'approved', timezone('utc', now()), '{home-care}', '{lekki}' from u`);
      await ctx.admin.query("select set_config('askalert.vendor_internal', '', false)");
      await ctx.admin.query('analyze public.vendor_profiles');
      const at = performance.now();
      const page = await desk(ctx, staff.operations, { status: 'approved' });
      const ms = Math.round(performance.now() - at);
      console.log(`        ${page.total} vendors, a page of ${page.rows.length} in ${ms} ms`);
      assert.equal(page.rows.length, 25);
      assert.ok(ms < 1500, `${ms} ms`);
      await ctx.admin.query('set enable_seqscan = off');
      const plan = (await ctx.admin.query("explain select count(*) from public.bookings where vendor_profile_id = gen_random_uuid()")).rows.map((r) => Object.values(r)[0]).join(' ');
      await ctx.admin.query('reset enable_seqscan');
      assert.match(plan, /bookings_vendor_profile_idx/);
    },
  },
  {
    name: 'the rollback and the migration both run again',
    async run(ctx) {
      const { staff } = world(ctx);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      await assert.rejects(() => desk(ctx, staff.super), /does not exist/);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.ok((await desk(ctx, staff.super)).total > 0);
    },
  },
];
