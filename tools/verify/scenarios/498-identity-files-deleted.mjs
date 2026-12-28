import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deleteOldIdentityFiles } from '../../../supabase/functions/process-jobs/identity-file-runtime.ts';
import { createVendor, signedIn } from '../helpers.mjs';
import { one, staff } from '../p38-fixtures.mjs';

export const title = 'Vendor identity files are deleted after the set number of days: never one that waits for a decision, never another kind of file';

const service = { role: 'service_role' };
const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

/** The job as process-jobs runs it. Storage is a list of the paths it was asked to remove. */
function job(ctx, { storageFails = false } = {}) {
  const removed = [];
  const args = { service_identity_files_to_delete: 'p_limit', service_identity_files_deleted: 'p_ids' };
  const client = {
    rpc: (fn, input) => ctx.as(service, async (c) => {
      const rows = (await c.query(`select * from public.${fn}($1)`, [input[args[fn]]])).rows;
      return { data: fn.endsWith('to_delete') ? rows : rows[0][fn], error: null };
    }).catch((error) => ({ data: null, error })),
    storage: { from: (bucket) => ({ remove: async (paths) => {
      assert.equal(bucket, 'vendor-documents');
      if (storageFails) return { error: { message: 'down' } };
      removed.push(...paths);
      return { error: null };
    } }) },
  };
  return deleteOldIdentityFiles(client).then((result) => ({ result, removed }));
}

async function vendorWith(ctx, status, { days = 40, kinds = ['government_id', 'work_sample'] } = {}) {
  const v = await createVendor(ctx.admin, ctx.as, { status: status === 'draft' ? 'draft' : 'approved' });
  await ctx.admin.query('delete from public.vendor_documents where vendor_profile_id = $1', [v.profileId]);
  for (const kind of kinds) {
    await ctx.admin.query(
      `insert into public.vendor_documents (vendor_profile_id, owner_user_id, kind, file_name, mime, bytes, storage_path, status, scanned, scan_result, sha256, created_at, uploaded_at)
       values ($1::uuid, $2, $3::public.vendor_document_kind, 'my name.jpg', 'image/jpeg', 100, $1::uuid || '/' || $3 || '/' || gen_random_uuid() || '.jpg', 'clean', true, '{}'::jsonb, repeat('a', 64), now() - make_interval(days => $4), now() - make_interval(days => $4))`,
      [v.profileId, v.userId, kind, days]);
  }
  await setProfile(ctx, "update public.vendor_profiles set status = $2::public.vendor_profile_status, reviewed_at = case when $2::text = 'draft' then null else now() - make_interval(days => $3) end where id = $1", [v.profileId, status, days]);
  return v;
}
const setProfile = async (ctx, sql, params) => {
  await ctx.admin.query("select set_config('askalert.vendor_internal', 'on', false)");
  await ctx.admin.query(sql, params);
  await ctx.admin.query("select set_config('askalert.vendor_internal', '', false)");
};
const doc = async (ctx, v, kind = 'government_id') => (await ctx.admin.query('select * from public.vendor_documents where vendor_profile_id = $1 and kind::text = $2', [v.profileId, kind])).rows[0];
const usable = async (ctx, v) => (await ctx.admin.query('select kind::text as k from public.vendor_usable_documents($1) order by 1', [v.profileId])).rows.map((r) => r.k);

export async function setup(ctx) {
  // Files other scenarios left behind are not what is tested here.
  await ctx.admin.query("update public.vendor_documents set file_deleted_at = now() where file_deleted_at is null");
  return { ...ctx, boss: await staff(ctx, 'admin_super') };
}

export const tests = [
  {
    name: 'the ID of a vendor approved 40 days ago goes; the work photo stays; the record says it was checked, without the file name',
    async run(ctx) {
      const old = await vendorWith(ctx, 'approved');
      const recent = await vendorWith(ctx, 'approved', { days: 20 });
      const before = await doc(ctx, old);
      const { result, removed } = await job(ctx);
      assert.deepEqual(result, { ok: true, due: 1, deleted: 1 });
      assert.deepEqual(removed, [before.storage_path]);
      const after = await doc(ctx, old);
      assert.deepEqual([after.status, after.scanned, after.file_name, after.sha256], ['clean', true, 'deleted', null]);
      assert.ok(after.file_deleted_at);
      assert.equal((await doc(ctx, old, 'work_sample')).file_deleted_at, null);
      assert.equal((await doc(ctx, recent)).file_deleted_at, null);
      assert.deepEqual(await usable(ctx, old), ['government_id', 'work_sample'], 'the vendor stays approved with it');
      const { payload } = (await ctx.admin.query("select payload from public.audit_log where action = 'identity_files_deleted' order by created_at desc limit 1")).rows[0];
      assert.deepEqual(payload, { count: 1 }, 'a count and nothing else');
      assert.deepEqual((await job(ctx)).result, { ok: true, due: 0, deleted: 0 }, 'once only');
    },
  },
  {
    name: 'a file that waits for our decision stays, and so do the files of a suspended vendor; an unfinished application is asked for its file again',
    async run(ctx) {
      const waiting = await vendorWith(ctx, 'pending_review');
      const suspended = await vendorWith(ctx, 'suspended');
      const draft = await vendorWith(ctx, 'draft', { kinds: ['government_id', 'live_face', 'guarantor_id', 'proof_of_address'] });
      const { result } = await job(ctx);
      assert.deepEqual(result, { ok: true, due: 3, deleted: 3 });
      for (const v of [waiting, suspended]) assert.equal((await doc(ctx, v)).file_deleted_at, null);
      assert.equal((await doc(ctx, draft)).status, 'expired');
      assert.deepEqual(await usable(ctx, draft), ['proof_of_address']);
    },
  },
  {
    name: 'an approved vendor who is reviewed again must send the ID again',
    async run(ctx) {
      const v = await vendorWith(ctx, 'approved');
      await job(ctx);
      await setProfile(ctx, "update public.vendor_profiles set status = 'needs_info' where id = $1", [v.profileId]);
      assert.deepEqual(await usable(ctx, v), ['work_sample']);
    },
  },
  {
    name: 'when storage is down nothing is marked as deleted, and the next run tries again',
    async run(ctx) {
      const v = await vendorWith(ctx, 'approved');
      assert.deepEqual((await job(ctx, { storageFails: true })).result, { ok: false, due: 1, deleted: 0 });
      assert.equal((await doc(ctx, v)).file_deleted_at, null);
      assert.equal((await job(ctx)).result.deleted, 1);
      const { storage_path: path } = await doc(ctx, v);
      await assert.rejects(() => one(ctx, ctx.boss, 'select public.admin_open_vendor_document($1) as r', [path]), /no_document|file_deleted/);
      const listed = await ctx.as(signedIn(ctx.boss.userId), (c) => c.query('select kind, status from public.admin_list_vendor_documents($1) order by kind', [v.profileId]));
      assert.deepEqual(listed.rows, [{ kind: 'government_id', status: 'file_deleted' }, { kind: 'work_sample', status: 'clean' }]);
    },
  },
  {
    name: 'the number of days is a setting; the unused one is gone; nobody but the job may call it',
    async run(ctx) {
      const v = await vendorWith(ctx, 'approved', { days: 20 });
      assert.equal((await job(ctx)).result.due, 0);
      await one(ctx, ctx.boss, "select public.admin_save_usage_setting('identity_file_days', 10, 'the lawyer asked for a shorter time') as r", []);
      assert.ok((await job(ctx)).result.deleted >= 1);
      assert.ok((await doc(ctx, v)).file_deleted_at);
      await one(ctx, ctx.boss, "select public.admin_undo_usage_setting('identity_file_days', 'back to thirty days') as r", []);
      assert.equal((await ctx.admin.query("select 1 from public.app_settings where key = 'verification.identity_retention_days'")).rowCount, 0);
      await assert.rejects(() => one(ctx, ctx.boss, "select public.set_verification_setting('verification.identity_retention_days', '{\"days\": 30}'::jsonb) as r", []), /unknown_setting/);
      for (const call of ['service_identity_files_to_delete(1)', `service_identity_files_deleted(array['${randomUUID()}']::uuid[])`])
        await assert.rejects(() => one(ctx, ctx.boss, `select public.${call} as r`, []), /permission denied/);
    },
  },
  {
    name: 'the rollback of 408 runs and the migration applies again',
    async run(ctx) {
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('supabase/rollbacks/20261211000408_identity_file_deletion.down.sql'));
        assert.equal((await ctx.admin.query("select value ->> 'days' as d from public.app_settings where key = 'verification.identity_retention_days'")).rows[0].d, '30');
        await ctx.admin.query(source('supabase/migrations/20261211000408_identity_file_deletion.sql'));
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
