import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asAnon, asUser, newUser, staffUser, svc } from '../p24x-fixtures.mjs';
import { reapplyLater } from '../p28-fixtures.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Report a mistake: both sides report, staff queue with who and why, and no deleting a chat under review';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const report = (as, who, conv, category, messageId = null, note = null) =>
  asUser(as, who, 'select public.report_chat_mistake($1, $2, $3, $4) as r', [conv, category, messageId, note]).then((r) => r.rows[0].r);

async function world(ctx) {
  const c = await makeChat(ctx, { involvement: 'relay' });
  const vendorId = c.vendor.userId ?? c.vendor;
  const first = await send(ctx.as, c.buyer, c.conversationId, 'The price was fifteen thousand');
  await send(ctx.as, c.vendor, c.conversationId, 'No it was twenty');
  return { ...c, vendorId, messageId: first.message_id };
}

const age = (admin, conv) =>
  admin.query("update public.messages set created_at = now() - interval '100 days' where conversation_id = $1", [conv]);
const bodies = async (admin, conv) =>
  (await admin.query('select count(body)::int as n from public.messages where conversation_id = $1', [conv])).rows[0].n;
const retention = (as) => svc(as, 'select public.run_message_retention()');

export const tests = [
  {
    name: 'buyer and vendor report a message or the chat; outsiders, staff and anon cannot',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      const a = await report(as, w.buyer, w.conversationId, 'wrong_amount', w.messageId, 'call me on 08031234567');
      await report(as, w.vendorId, w.conversationId, 'wrongly_blocked');
      const rows = (await admin.query('select * from public.chat_mistake_reports where conversation_id = $1 order by created_at', [w.conversationId])).rows;
      assert.deepEqual(rows.map((r) => [r.reporter_role, r.category, r.status]), [['buyer', 'wrong_amount', 'open'], ['vendor', 'wrongly_blocked', 'open']]);
      assert.equal(rows[0].message_id, w.messageId);
      assert.doesNotMatch(rows[0].note, /0803/);
      assert.deepEqual(Object.keys(a).sort(), ['ok', 'report_id'], 'the reporter learns nothing about the other side');
      for (const who of [await newUser(admin), await staffUser(admin, 'admin_super')]) {
        await assert.rejects(report(as, who, w.conversationId, 'other'), /not_participant/);
      }
      await assert.rejects(asAnon(as, "select public.report_chat_mistake($1, 'other')", [w.conversationId]), /permission denied/);
      await assert.rejects(report(as, w.buyer, w.conversationId, 'spam'), /invalid_category/);
      await assert.rejects(asUser(as, w.buyer, 'select * from public.chat_mistake_reports'), /permission denied/);
    },
  },
  {
    name: 'ten reports an hour for each reporter',
    async run(ctx) {
      const w = await world(ctx);
      for (let i = 0; i < 10; i += 1) await report(ctx.as, w.buyer, w.conversationId, 'other');
      await assert.rejects(report(ctx.as, w.buyer, w.conversationId, 'other'), /rate_limited/);
      await report(ctx.as, w.vendorId, w.conversationId, 'other');
    },
  },
  {
    name: 'staff queue: read by staff, resolved once with who and a note',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      const r = await report(as, w.buyer, w.conversationId, 'wrong_information');
      const support = await staffUser(admin, 'admin_support');
      const reader = await staffUser(admin, 'admin_readonly');
      const list = (await asUser(as, reader, "select public.admin_list_mistake_reports('open') as r")).rows[0].r;
      const mine = list.find((x) => x.id === r.report_id);
      assert.ok(mine);
      assert.doesNotMatch(JSON.stringify(mine), /reporter_user_id|email|phone/);
      await assert.rejects(asUser(as, w.buyer, "select public.admin_list_mistake_reports('open')"), /permission_denied/);
      await assert.rejects(asUser(as, reader, "select public.admin_resolve_mistake_report($1, 'checked it')", [r.report_id]), /permission_denied/);
      await assert.rejects(asUser(as, support, 'select public.admin_resolve_mistake_report($1, null)', [r.report_id]), /reason_required/);
      await asUser(as, support, "select public.admin_resolve_mistake_report($1, 'price confirmed with both')", [r.report_id]);
      const row = (await admin.query('select * from public.chat_mistake_reports where id = $1', [r.report_id])).rows[0];
      assert.deepEqual([row.status, row.handled_by, row.resolution_note], ['resolved', support, 'price confirmed with both']);
      const again = (await asUser(as, support, "select public.admin_resolve_mistake_report($1, 'second go') as r", [r.report_id])).rows[0].r;
      assert.equal(again.ok, false);
    },
  },
  {
    name: 'retention leaves a reported chat alone until the report is closed',
    async run(ctx) {
      const { admin, as } = ctx;
      const open = await world(ctx);
      const quiet = await world(ctx);
      const r = await report(as, open.buyer, open.conversationId, 'other');
      await age(admin, open.conversationId);
      await age(admin, quiet.conversationId);
      await retention(as);
      assert.equal(await bodies(admin, open.conversationId), 2, 'kept while the report is open');
      assert.equal(await bodies(admin, quiet.conversationId), 0, 'other chats are cleared as before');
      const support = await staffUser(admin, 'admin_support');
      await asUser(as, support, "select public.admin_resolve_mistake_report($1, 'closed for test')", [r.report_id]);
      await retention(as);
      assert.equal(await bodies(admin, open.conversationId), 0);
    },
  },
  {
    name: 'retention also keeps a chat with an open abuse report',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      await asUser(as, w.buyer, "select public.conversation_report_abuse($1, 'rude', null, 'harassment')", [w.conversationId]);
      await age(admin, w.conversationId);
      await retention(as);
      assert.equal(await bodies(admin, w.conversationId), 2);
    },
  },
  {
    name: 'rollback restores the earlier jobs and re-applies cleanly',
    async run({ admin }) {
      await admin.query(sqlFile('rollbacks', '20261211000215_chat_mistake_reports.down.sql'));
      assert.equal((await admin.query("select to_regclass('public.chat_mistake_reports') as t")).rows[0].t, null);
      await admin.query(sqlFile('migrations', '20261211000215_chat_mistake_reports.sql'));
      await reapplyLater(admin, 219);
    },
  },
];
