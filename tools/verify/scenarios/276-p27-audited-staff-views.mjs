import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asUser, newUser, staffUser, svc } from '../p24x-fixtures.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Staff views of chat text and contacts need a reason, leave a record, share the hourly limit; no direct reads';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const rows = async (admin, staff) =>
  (await admin.query('select surface, reason_code, case_id, note, message_count from public.staff_chat_views where staff_id = $1 order by viewed_at', [staff])).rows;
const rpc = (as, who, sql, params = []) => asUser(as, who, `select ${sql} as r`, params).then((r) => r.rows[0].r);

async function world(ctx) {
  const c = await makeChat(ctx, { involvement: 'relay' });
  const first = await send(ctx.as, c.buyer, c.conversationId, 'The paint colour is wrong');
  await send(ctx.as, c.vendor, c.conversationId, 'I will redo it');
  const report = await rpc(ctx.as, c.buyer, "public.conversation_report_abuse($1, 'rude, call 0803 123 4567', $2, 'harassment')", [c.conversationId, first.message_id]);
  const ops = await staffUser(ctx.admin, 'admin_operations');
  const support = await staffUser(ctx.admin, 'admin_support');
  const readonly = await staffUser(ctx.admin, 'admin_readonly');
  const boss = await staffUser(ctx.admin, 'admin_super');
  return { ...c, reportId: report.report_id, ops, support, readonly, boss };
}

export const tests = [
  {
    name: 'the chat report list has no text, email or phone; opening needs a role and a reason and is recorded',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      const list = await rpc(as, w.readonly, "public.admin_list_chat_reports('open')");
      const mine = list.find((r) => r.id === w.reportId);
      for (const key of ['reported_message', 'recent_messages', 'reporter_email', 'reporter_phone']) assert.equal(mine[key], undefined, key);
      assert.doesNotMatch(JSON.stringify(mine), /paint|0803|@/);
      await assert.rejects(rpc(as, w.readonly, "public.admin_open_chat_report($1, 'report')", [w.reportId]), /permission_denied/);
      await assert.rejects(rpc(as, w.ops, 'public.admin_open_chat_report($1, null)', [w.reportId]), /reason_required/);
      await assert.rejects(rpc(as, w.ops, 'public.admin_reveal_report_contact($1, null)', [w.reportId]), /reason_required/);
      await assert.rejects(rpc(as, w.buyer, "public.admin_reveal_report_contact($1, 'let me see')", [w.reportId]), /permission_denied/);
      assert.deepEqual(await rows(admin, w.ops), []);
      const opened = await rpc(as, w.ops, "public.admin_open_chat_report($1, 'report')", [w.reportId]);
      assert.equal(opened.reported_message, 'The paint colour is wrong');
      const contact = await rpc(as, w.ops, "public.admin_reveal_report_contact($1, 'calling about the report')", [w.reportId]);
      assert.ok(contact.email);
      assert.deepEqual(await rows(admin, w.ops), [
        { surface: 'chat_report', reason_code: 'report', case_id: w.reportId, note: null, message_count: 2 },
        { surface: 'reporter_contact', reason_code: 'report', case_id: w.reportId, note: 'calling about the report', message_count: 0 },
      ]);
    },
  },
  {
    name: 'the review queue has no text; each message is opened with a reason and recorded',
    async run(ctx) {
      const { admin, as } = ctx;
      await admin.query("update public.app_settings set value = jsonb_build_object('mode', 'enforce') where key = 'moderator.mode'");
      const w = await world(ctx);
      const sent = await send(as, w.vendor, w.conversationId, 'Please bring the blue receipt on Friday');
      const review = (await admin.query('select id from public.moderation_reviews where message_id = $1', [sent.message_id])).rows[0];
      await svc(as, 'select public.moderation_to_person($1, $2)', [review.id, 'model_unsure']);
      await admin.query("update public.app_settings set value = jsonb_build_object('mode', 'off') where key = 'moderator.mode'");
      const queue = await rpc(as, w.readonly, 'public.admin_moderation_queue()');
      assert.ok(queue.items.some((i) => i.id === review.id));
      assert.doesNotMatch(JSON.stringify(queue), /blue receipt/);
      await assert.rejects(rpc(as, w.readonly, "public.admin_open_review_message($1, 'moderation_flag')", [review.id]), /permission_denied/);
      const opened = await rpc(as, w.support, "public.admin_open_review_message($1, 'moderation_flag')", [review.id]);
      assert.equal(opened.body, 'Please bring the blue receipt on Friday');
      assert.deepEqual((await rows(admin, w.support)).map((r) => [r.surface, r.case_id]), [['review_queue', review.id]]);
    },
  },
  {
    name: 'one hourly limit covers every view, and these records cannot be changed',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      await rpc(as, w.boss, "public.admin_set_chat_view_limit(2, 'limit test value')");
      await rpc(as, w.ops, "public.admin_open_chat_report($1, 'report')", [w.reportId]);
      await rpc(as, w.ops, "public.admin_reveal_report_contact($1, 'calling about the report')", [w.reportId]);
      await assert.rejects(rpc(as, w.ops, "public.admin_open_chat_report($1, 'report')", [w.reportId]), /rate_limited/);
      await assert.rejects(rpc(as, w.ops, "public.admin_reveal_report_contact($1, 'once more please')", [w.reportId]), /rate_limited/);
      await rpc(as, w.boss, "public.admin_set_chat_view_limit(30, 'back to normal')");
      await assert.rejects(admin.query("update public.staff_chat_views set surface = 'chat_viewer'"), /append_only/);
      const audit = await rpc(as, w.boss, 'public.admin_list_chat_views($1, null)', [w.ops]);
      assert.deepEqual(audit.views.map((v) => v.surface).sort(), ['chat_report', 'reporter_contact']);
    },
  },
  {
    name: 'staff without a seat cannot read chat messages by table, chat function or chat list; participants still can',
    async run(ctx) {
      const { as } = ctx;
      const w = await world(ctx);
      const direct = (who) => asUser(as, who, 'select count(*)::int as n from public.messages where conversation_id = $1', [w.conversationId]).then((r) => r.rows[0].n);
      for (const who of [w.ops, w.support, w.readonly, w.boss]) {
        assert.equal(await direct(who), 0);
        await assert.rejects(rpc(as, who, 'public.conversation_get_messages($1)', [w.conversationId]), /forbidden/);
        const list = await rpc(as, who, 'public.conversation_list_for_me()');
        assert.ok(!list.some((c) => c.id === w.conversationId));
      }
      assert.equal(await direct(w.buyer), 2);
      assert.equal((await rpc(as, w.buyer, 'public.conversation_get_messages($1)', [w.conversationId])).length, 2);
      assert.ok((await rpc(as, w.buyer, 'public.conversation_list_for_me()')).some((c) => c.id === w.conversationId));
    },
  },
  {
    name: 'an unverified phone on a profile gives no seat; a verified one does',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await world(ctx);
      const other = await newUser(admin);
      const phone = `+23481${Math.floor(10000000 + Math.random() * 89999999)}`;
      await admin.query('update public.profiles set phone_e164 = $2 where id = $1', [other, phone]);
      const identity = (await admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id', [phone, `h-${phone}`])).rows[0].id;
      await admin.query("insert into public.conversation_participants (conversation_id, participant_key, role, whatsapp_identity_id) values ($1, $3, 'buyer', $2)", [w.conversationId, identity, `wa:${identity}`]);
      await assert.rejects(rpc(as, other, 'public.conversation_get_messages($1)', [w.conversationId]), /forbidden/);
      await admin.query('insert into public.verified_phones (user_id, phone_e164) values ($1, $2)', [other, phone]);
      assert.equal((await rpc(as, other, 'public.conversation_get_messages($1)', [w.conversationId])).length, 2);
    },
  },
  {
    name: 'the rollback restores the earlier views and re-applies cleanly',
    async run({ admin }) {
      await admin.query(sqlFile('rollbacks', '20261211000218_audited_staff_views.down.sql'));
      assert.equal((await admin.query("select to_regprocedure('public.admin_open_chat_report(uuid,text,text)') as f")).rows[0].f, null);
      await admin.query(sqlFile('migrations', '20261211000218_audited_staff_views.sql'));
    },
  },
];
