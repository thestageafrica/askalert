import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asAnon, asUser, newUser, staffUser, svc } from '../p24x-fixtures.mjs';
import { reapplyLater } from '../p28-fixtures.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Staff chat viewer: who may open, case and reason, aliases only, append-only record, hourly limit';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const open = (as, who, conv, reason, note = null, caseId = null) =>
  asUser(as, who, 'select public.admin_open_conversation($1, $2, $3, $4) as r', [conv, reason, note, caseId]).then((r) => r.rows[0].r);
const views = async (admin) => (await admin.query('select count(*)::int as n from public.staff_chat_views')).rows[0].n;

async function world(ctx) {
  const c = await makeChat(ctx, { involvement: 'relay' });
  await send(ctx.as, c.buyer, c.conversationId, 'Hello, the sink is leaking');
  await send(ctx.as, c.vendor.userId ?? c.vendor, c.conversationId, 'I can come on Friday, call 0803 123 4567');
  const support = await staffUser(ctx.admin, 'admin_support');
  const boss = await staffUser(ctx.admin, 'admin_super');
  return { ...c, support, boss };
}

export const tests = [
  {
    name: 'only support and super admins open a chat; a reason and a matching case are required',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      const before = await views(admin);
      for (const role of ['admin_operations', 'admin_readonly']) {
        const who = await staffUser(admin, role);
        await assert.rejects(open(as, who, w.conversationId, 'safety_check', 'routine check'), /permission_denied/);
      }
      await assert.rejects(open(as, w.buyer, w.conversationId, 'safety_check', 'routine check'), /permission_denied/);
      await assert.rejects(asAnon(as, "select public.admin_open_conversation($1, 'report', null, null)", [w.conversationId]), /permission denied/);
      await assert.rejects(open(as, w.support, w.conversationId, 'because'), /reason_required/);
      await assert.rejects(open(as, w.support, w.conversationId, 'safety_check'), /reason_required/);
      await assert.rejects(open(as, w.support, w.conversationId, 'safety_check', 'ring 08031234567'), /reason_has_contact/);
      await assert.rejects(open(as, w.support, w.conversationId, 'report'), /case_not_found/);
      assert.equal(await views(admin), before, 'a refused opening records nothing');
    },
  },
  {
    name: 'staff see the aliases and the masked text, with one record per opening tied to the report',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      const report = (await asUser(as, w.buyer, "select public.conversation_report_abuse($1, 'rude', null, 'harassment') as r", [w.conversationId])).rows[0].r;
      const out = await open(as, w.support, w.conversationId, 'report');
      assert.equal(out.messages.length, 2);
      assert.match(out.buyer_label, /^Buyer/);
      const text = JSON.stringify(out);
      assert.doesNotMatch(text, /0803|123 4567|@|user_id|phone/);
      for (const id of [w.buyer, w.vendor.userId ?? w.vendor]) assert.ok(!text.includes(String(id)), 'no account ids');
      const row = (await admin.query('select * from public.staff_chat_views where id = $1', [out.view_id])).rows[0];
      assert.deepEqual(
        [row.staff_id, row.conversation_id, row.reason_code, row.case_id, row.message_count],
        [w.support, w.conversationId, 'report', report.report_id, 2],
      );
    },
  },
  {
    name: 'the record cannot be changed or removed, and only a super admin lists it',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      await open(as, w.support, w.conversationId, 'safety_check', 'routine check');
      for (const sql of ['update public.staff_chat_views set message_count = 0', 'delete from public.staff_chat_views', 'truncate public.staff_chat_views']) {
        await assert.rejects(admin.query(sql), /append_only/);
        await assert.rejects(asUser(as, w.boss, sql), /permission denied/);
        await assert.rejects(svc(as, sql), /permission denied/);
      }
      await assert.rejects(asUser(as, w.support, 'select public.admin_list_chat_views()'), /permission_denied/);
      const byStaff = (await asUser(as, w.boss, 'select public.admin_list_chat_views($1, null) as r', [w.support])).rows[0].r;
      assert.equal(byStaff.views.length, 1);
      const byChat = (await asUser(as, w.boss, 'select public.admin_list_chat_views(null, $1) as r', [w.conversationId])).rows[0].r;
      assert.equal(byChat.views[0].reason_code, 'safety_check');
    },
  },
  {
    name: 'the hourly limit applies per staff member and only a super admin changes it, with a record',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      await assert.rejects(asUser(as, w.support, "select public.admin_set_chat_view_limit(5, 'more work today')"), /permission_denied/);
      await asUser(as, w.boss, "select public.admin_set_chat_view_limit(2, 'pilot starting value')");
      await open(as, w.support, w.conversationId, 'safety_check', 'routine check');
      await open(as, w.support, w.conversationId, 'safety_check', 'routine check');
      await assert.rejects(open(as, w.support, w.conversationId, 'safety_check', 'routine check'), /rate_limited/);
      await open(as, w.boss, w.conversationId, 'safety_check', 'routine check');
      const audit = await admin.query("select payload from public.audit_log where action = 'staff_chat_view_limit'");
      assert.deepEqual(audit.rows.map((r) => r.payload), [{ per_hour: 2, reason: 'pilot starting value' }]);
      await asUser(as, w.boss, "select public.admin_set_chat_view_limit(30, 'back to normal')");
    },
  },
  {
    name: 'rollback removes the viewer and re-applies cleanly',
    async run({ admin }) {
      await admin.query(sqlFile('rollbacks', '20261211000214_staff_chat_viewer.down.sql'));
      const gone = await admin.query("select to_regclass('public.staff_chat_views') as t");
      assert.equal(gone.rows[0].t, null);
      await admin.query(sqlFile('migrations', '20261211000214_staff_chat_viewer.sql'));
      await reapplyLater(admin, 218, 221);
    },
  },
];
