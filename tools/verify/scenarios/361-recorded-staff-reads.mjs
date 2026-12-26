import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { attempt, newUser } from '../p24x-fixtures.mjs';
import { makeChat } from '../p23x-fixtures.mjs';
import { call } from '../p13x-fixtures.mjs';

export const title = 'Staff reads of personal data are recorded, and staff no longer read those tables directly';

const sql = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const UP = () => sql('migrations', '20261211000299_recorded_staff_reads.sql');
const DOWN = () => sql('rollbacks', '20261211000299_recorded_staff_reads.down.sql');

// Earlier scenarios roll older migrations off and on, which can re-create a wrapped function: the migration can be run again.
export async function setup({ admin }) {
  await admin.query(UP());
  return {};
}

const reads = async (ctx, staff) =>
  (
    await ctx.admin.query("select table_name, record_id, payload from public.audit_log where actor = $1 and action = 'staff_read' order by created_at", [
      staff.userId,
    ])
  ).rows;
const as = (ctx, who, text, params) => call(ctx.as, who, text, params);
const staffRole = (who) => ({ role: 'authenticated', sub: who.userId });

async function world(ctx) {
  const chat = await makeChat(ctx);
  const staff = await createAdmin(ctx.admin, 'admin_super');
  const booked = chat.world;
  const thread = (
    await ctx.admin.query("insert into public.threads (request_id, status, channel) values ($1, 'open', 'whatsapp') returning id", [chat.requestId])
  ).rows[0].id;
  return { ...chat, staff, thread, buyerId: booked.buyer };
}

export const tests = [
  {
    name: 'each personal-data read is recorded with who, kind, record and time, never content, and shows in the audit log',
    async run(ctx) {
      const w = await world(ctx);
      const calls = [
        ['user_contacts', null, "select * from public.admin_list_users('')", []],
        ['user_phone', w.buyerId, 'select public.admin_get_user_phone($1)', [w.buyerId]],
        ['vendor_record', w.vendor.profileId, 'select public.admin_get_vendor($1)', [w.vendor.profileId]],
        ['vendor_list', null, 'select * from public.admin_list_vendors()', []],
        ['request_record', w.requestId, 'select public.admin_get_request($1)', [w.requestId]],
        ['visit_case_contacts', null, 'select public.admin_list_visit_cases()', []],
        ['bank_reviews', null, 'select public.admin_list_bank_reviews()', []],
        ['usage_users', null, 'select public.admin_list_usage_users()', []],
        ['payment_search', null, 'select public.admin_search_payments()', []],
        ['visit_photo_log', null, 'select public.admin_visit_photo_log()', []],
        ['profile_photo_queue', null, 'select * from public.list_avatar_queue()', []],
        ['whatsapp_desk', null, 'select public.desk_poll()', []],
        ['whatsapp_thread', w.thread, 'select public.desk_thread_messages($1)', [w.thread]],
        ['whatsapp_media', w.thread, 'select public.desk_thread_media($1)', [w.thread]],
        ['request_chat', w.requestId, 'select public.admin_request_chat($1)', [w.requestId]],
        ['claim_texts', null, 'select public.admin_list_claims()', []],
        ['support_cases', null, 'select public.admin_list_support_cases()', []],
        ['chat_mistake_reports', null, 'select public.admin_list_mistake_reports()', []],
      ];
      for (const [, , text, params] of calls) await as(ctx, w.staff, text, params);
      for (const [, , text, params] of calls) await as(ctx, w.staff, text, params);
      const rows = await reads(ctx, w.staff);
      assert.deepEqual(
        rows.map((r) => [r.table_name, r.record_id]),
        calls.map(([kind, id]) => [kind, id]),
        'one entry each, the repeat within ten minutes adds none',
      );
      assert.ok(rows.every((r) => Object.keys(r.payload).length === 0));
      const log = await as(ctx, w.staff, "select * from public.admin_list_audit('staff_read', null, 500)");
      assert.ok(log.rows.filter((r) => r.actor === w.staff.userId).length === calls.length);
    },
  },
  {
    name: 'every wrapped read keeps its caller check, and the unrecorded original is closed to every client role',
    async run(ctx) {
      const stranger = await newUser(ctx.admin);
      const { rows } = await ctx.admin.query(
        `select p.proname as name, p.oid::regprocedure::text as sig from pg_proc p
          where p.pronamespace = 'public'::regnamespace and p.proname like '%\\_unrecorded'`,
      );
      assert.equal(rows.length, 25);
      for (const { sig } of rows) {
        for (const role of ['anon', 'authenticated', 'service_role']) {
          const r = await ctx.admin.query('select has_function_privilege($1, $2, \'execute\') as ok', [role, sig]);
          assert.equal(r.rows[0].ok, false, `${role} ${sig}`);
        }
      }
      for (const text of ["select * from public.admin_list_users('')", 'select public.desk_poll()', 'select public.admin_search_payments()']) {
        const error = await attempt(ctx.as, { role: 'authenticated', sub: stranger }, text);
        assert.match(String(error?.message), /permission_denied|not_authori|forbidden|admin/i, text);
      }
      assert.equal((await ctx.admin.query('select 1 from public.audit_log where actor = $1', [stranger])).rowCount, 0);
    },
  },
  {
    name: 'staff read no contact, identity, bank or message rows from a table; the owner still reads their own',
    async run(ctx) {
      const w = await world(ctx);
      const count = async (who, table) => (await as(ctx, who, `select count(*)::int as n from public.${table}`)).rows[0].n;
      for (const table of [
        'vendor_profiles',
        'requests',
        'verified_phones',
        'identity_checks',
        'whatsapp_identities',
        'vendor_bank_accounts',
        'support_tickets',
        'claims',
        'vendor_leads',
        'message_media',
        'payment_events',
      ]) {
        assert.equal(await count(w.staff, table), 0, table);
      }
      assert.equal(await count(w.buyer, 'requests'), 1);
      assert.equal(await count(w.vendor, 'vendor_profiles'), 1);
      for (const table of ['webhook_events', 'whatsapp_outbox', 'job_dead_letters']) {
        const error = await attempt(ctx.as, staffRole(w.staff), `select payload from public.${table}`);
        assert.equal(error?.code, '42501', table);
        assert.equal(await attempt(ctx.as, staffRole(w.staff), `select count(id) from public.${table}`), null, table);
      }
      assert.equal(await attempt(ctx.as, staffRole(w.staff), 'select received_at from public.webhook_events'), null);
    },
  },
  {
    name: 'a chat photo opens for staff only after they open that chat on the record',
    async run(ctx) {
      const w = await world(ctx);
      const path = `${w.conversationId}/p361.jpg`;
      await ctx.admin.query(
        "insert into public.chat_attachments (conversation_id, uploader_user_id, storage_path, status) values ($1, $2, $3, 'clean')",
        [w.conversationId, w.buyerId, path],
      );
      const sees = async (who) => (await as(ctx, who, 'select public.can_view_chat_file($1) as ok', [path])).rows[0].ok;
      assert.equal(await sees(w.vendor), true);
      assert.equal(await sees(w.staff), false);
      await as(ctx, w.staff, 'select public.admin_request_chat($1)', [w.requestId]);
      assert.equal(await sees(w.staff), true);
    },
  },
  {
    name: 'the rollback puts the old functions and rules back, and the migration runs again',
    async run(ctx) {
      const w = await world(ctx);
      await ctx.admin.query(DOWN());
      try {
        assert.equal((await ctx.admin.query("select 1 from pg_proc where proname like '%\\_unrecorded'")).rowCount, 0);
        await as(ctx, w.staff, 'select public.desk_poll()');
        assert.equal((await reads(ctx, w.staff)).length, 0);
        assert.ok((await as(ctx, w.staff, 'select count(*)::int as n from public.requests')).rows[0].n > 0);
      } finally {
        await ctx.admin.query(UP());
      }
      await as(ctx, w.staff, 'select public.desk_poll()');
      assert.equal((await reads(ctx, w.staff)).length, 1);
    },
  },
];
