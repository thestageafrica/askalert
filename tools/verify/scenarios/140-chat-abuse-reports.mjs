import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';

export const title = 'Chat abuse reports: report, admin list, decide, who may call what';

const call = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));

export async function setup(ctx) {
  const { admin, as } = ctx;
  const ops = await createAdmin(admin, 'admin_operations');
  const readOnly = await createAdmin(admin, 'admin_readonly');
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@buyer.test`]);
  const strangerId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [strangerId, `${strangerId}@plain.test`]);
  const { rows } = await admin.query(
    `insert into public.requests (buyer_user_id, category_slug, area_slug, need_payload, status, request_source, request_ref)
     values ($1, 'plumbing', 'lekki', '{"typeSlug":"repair","items":[{"serviceSlug":"leak-repair"}],"summary":"Fix a leak"}'::jsonb, 'active', 'web', 'ASK-ABUSE1')
     returning id`,
    [userId],
  );
  const sent = await call(as, ops, 'select public.admin_message_request_buyer($1, $2) as r', [rows[0].id, 'Hello, how can we help today?']);
  const conversationId = sent.rows[0].r.conversation_id;
  await admin.query("insert into public.messages (conversation_id, sender_role, channel, direction, kind, body) values ($1, 'buyer', 'app', 'in', 'text', 'You are all useless')", [conversationId]);
  return { admin, ops, readOnly, buyer: { userId }, stranger: { userId: strangerId }, conversationId, requestId: rows[0].id };
}

export const tests = [
  {
    name: 'a person in the chat can report it; a stranger cannot; empty reasons are refused',
    async run({ as, buyer, stranger, conversationId }) {
      await assert.rejects(call(as, stranger, 'select public.conversation_report_abuse($1, $2)', [conversationId, 'spam']), /not_participant/);
      await assert.rejects(call(as, buyer, 'select public.conversation_report_abuse($1, $2)', [conversationId, '   ']), /empty_reason/);
      const { rows } = await call(
        as,
        buyer,
        "select public.conversation_report_abuse($1, $2, null, 'harassment') as r",
        [conversationId, 'They were rude to me'],
      );
      assert.equal(rows[0].r.ok, true);
    },
  },
  {
    name: 'the report stores its category and reporter role, and raises an admin alert that links to the desk',
    async run({ admin, conversationId }) {
      const { rows } = await admin.query('select category, status, reporter_role from public.conversation_abuse_reports where conversation_id = $1', [conversationId]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].category, 'harassment');
      assert.equal(rows[0].status, 'open');
      assert.ok(rows[0].reporter_role);
      const note = await admin.query("select deep_link, severity from public.admin_notifications where entity_id = $1 and type = 'system'", [conversationId]);
      assert.equal(note.rows[0].deep_link, '/disputes/?tab=chat-reports');
      assert.equal(note.rows[0].severity, 'warn');
    },
  },
  {
    name: 'an unknown category becomes other, and more than five reports an hour are refused',
    async run({ as, buyer, conversationId }) {
      await call(as, buyer, "select public.conversation_report_abuse($1, 'odd', null, 'not-a-category')", [conversationId]);
      for (let i = 0; i < 3; i += 1) {
        await call(as, buyer, 'select public.conversation_report_abuse($1, $2)', [conversationId, `report ${i}`]);
      }
      await assert.rejects(call(as, buyer, 'select public.conversation_report_abuse($1, $2)', [conversationId, 'one too many']), /rate_limited/);
    },
  },
  {
    name: 'staff can list reports with the recent messages; a stranger cannot',
    async run({ as, ops, readOnly, buyer, conversationId }) {
      for (const who of [ops, readOnly]) {
        const { rows } = await call(as, who, "select public.admin_list_chat_reports('open') as r");
        const mine = rows[0].r.filter((r) => r.conversation_id === conversationId);
        assert.ok(mine.length >= 1);
        assert.equal(mine[0].recent_messages, undefined, 'the list carries no chat text');
        assert.equal(mine[0].request_ref, 'ASK-ABUSE1');
      }
      await assert.rejects(call(as, buyer, "select public.admin_list_chat_reports('open')"), /not_authorised/);
      const list = (await call(as, ops, "select public.admin_list_chat_reports('open') as r")).rows[0].r;
      const report = list.find((r) => r.conversation_id === conversationId);
      const opened = (await call(as, ops, "select public.admin_open_chat_report($1, 'report') as r", [report.id])).rows[0].r;
      assert.ok(opened.recent_messages.some((m) => m.body === 'You are all useless'));
    },
  },
  {
    name: 'closing a report needs a note and a role that may decide; the change is audited',
    async run({ as, admin, ops, readOnly, conversationId }) {
      const { rows } = await admin.query('select id from public.conversation_abuse_reports where conversation_id = $1 order by created_at limit 1', [conversationId]);
      const id = rows[0].id;
      await assert.rejects(call(as, readOnly, "select public.admin_set_chat_report_status($1, 'resolved', 'ok')", [id]), /not_authorised/);
      await assert.rejects(call(as, ops, "select public.admin_set_chat_report_status($1, 'resolved')", [id]), /note_required/);
      await call(as, ops, "select public.admin_set_chat_report_status($1, 'reviewing')", [id]);
      await call(as, ops, "select public.admin_set_chat_report_status($1, 'resolved', 'Warned the vendor.')", [id]);
      const after = await admin.query('select status, resolution_note, resolved_by from public.conversation_abuse_reports where id = $1', [id]);
      assert.equal(after.rows[0].status, 'resolved');
      assert.equal(after.rows[0].resolution_note, 'Warned the vendor.');
      assert.ok(after.rows[0].resolved_by);
      const audit = await admin.query("select 1 from public.audit_log where action = 'chat_report_status' and record_id = $1", [id]);
      assert.ok(audit.rows.length >= 2);
    },
  },
  {
    name: 'the reporter is told when review starts and when it is resolved, and the notice carries the team note',
    async run({ admin, buyer, conversationId }) {
      const { rows } = await admin.query(
        "select title, body, url, mode from public.notifications where user_id = $1 and event_type = 'chat_report_update' order by created_at",
        [buyer.userId],
      );
      assert.equal(rows.length, 2);
      assert.match(rows[0].title, /reviewing/i);
      assert.match(rows[1].title, /resolved/i);
      assert.ok(rows[1].body.includes('Warned the vendor.'), 'the note is in the notice');
      assert.equal(rows[1].url, `/app/chat/open/?id=${conversationId}`);
      assert.equal(rows[1].mode, 'buyer');
    },
  },
  {
    name: 'the admin list shows who reported, and a dismissal tells the reporter too',
    async run({ as, admin, ops, buyer, conversationId }) {
      await admin.query("update public.profiles set display_name = 'Ada Buyer', phone_e164 = '+2348031234567' where id = $1", [buyer.userId]);
      const { rows } = await call(as, ops, "select public.admin_list_chat_reports('all') as r");
      const mine = rows[0].r.filter((r) => r.conversation_id === conversationId);
      assert.equal(mine[0].reporter_name, 'Ada Buyer');
      assert.equal(mine[0].reporter_email, undefined);
      assert.equal(mine[0].reporter_phone, undefined);
      const contact = (await call(as, ops, "select public.admin_reveal_report_contact($1, 'following up the report') as r", [mine[0].id])).rows[0].r;
      assert.ok(String(contact.email).endsWith('@buyer.test'));
      assert.equal(contact.phone, '+2348031234567');
      assert.ok(Number(mine[0].reporter_report_count) >= 5);
      const open = mine.find((r) => r.status === 'open');
      await call(as, ops, "select public.admin_set_chat_report_status($1, 'dismissed', 'No breach found.')", [open.id]);
      const note = await admin.query("select body from public.notifications where user_id = $1 and event_type = 'chat_report_update' and title ilike '%reviewed%'", [buyer.userId]);
      assert.ok(note.rows[0].body.includes('No breach found.'));
    },
  },
];
