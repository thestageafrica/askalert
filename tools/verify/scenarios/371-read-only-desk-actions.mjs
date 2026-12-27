import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';

export const title = 'A read-only admin is refused by every WhatsApp desk and chat action, and nothing changes';

const sql = (kind, end) => readFileSync(new URL(`../../../supabase/${kind}/20261211000310_read_only_desk_actions${end}`, import.meta.url), 'utf8');
const REFUSED = /read_only|permission_denied|permission denied|not_allowed|not_admin|not_authori[sz]ed|forbidden/;

async function seed(ctx) {
  const one = async (text, params) => (await ctx.admin.query(text, params)).rows[0];
  const identity = (await one('insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id',
    [`+234807${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, randomUUID()])).id;
  const waBuyer = (await one("insert into public.whatsapp_buyers (whatsapp_identity_id, display_name) values ($1, 'Buyer') returning id", [identity])).id;
  const request = (await one(
    `insert into public.requests (category_slug, area_slug, need_payload, status, request_source, whatsapp_identity_id, whatsapp_buyer_id)
     values ('plumbing', 'lekki', '{}'::jsonb, 'active', 'whatsapp', $1, $2) returning id`, [identity, waBuyer])).id;
  const thread = (await one(
    "insert into public.threads (request_id, channel, whatsapp_identity_id, status, needs_reply) values ($1, 'whatsapp', $2, 'open', true) returning id",
    [request, identity])).id;
  const conversation = (await ctx.as({ role: 'service_role' }, (db) =>
    db.query('select public.conversation_ensure_buyer_concierge($1) as r', [request]))).rows[0].r.conversation_id;
  await ctx.admin.query(
    "insert into public.messages (conversation_id, thread_id, sender_role, channel, direction, kind, body, status) values ($1, $2, 'buyer', 'whatsapp', 'in', 'text', 'x', 'sent')",
    [conversation, thread]);
  return { identity, request, thread, conversation };
}

/** Every desk and chat action that changes something, with the arguments the screen sends. */
const actions = (w, message) => [
  ['admin_whatsapp_takeover($1, true, null)', [w.thread]],
  ['admin_whatsapp_takeover($1, false, null)', [w.thread]],
  ['admin_whatsapp_takeover($1, true, $2)', [w.thread, 'hello']],
  ['conversation_takeover($1)', [w.conversation]],
  ['conversation_handback($1)', [w.conversation]],
  ['admin_autopilot_takeover($1)', [w.request]],
  ['admin_whatsapp_reply($1, $2)', [w.thread, 'hello']],
  ["admin_whatsapp_send_media($1, 'a/b.jpg', 'image/jpeg', 10, 'b.jpg', 'x', 'image')", [w.thread]],
  ['admin_whatsapp_assign($1, null)', [w.thread]],
  ['admin_whatsapp_resolve($1, true)', [w.thread]],
  ['admin_whatsapp_resolve($1, false)', [w.thread]],
  ['admin_whatsapp_note($1, $2)', [w.thread, 'a note']],
  ["admin_whatsapp_set_tags($1, array['vip'])", [w.thread]],
  ['admin_whatsapp_mark_read($1, null)', [w.thread]],
  ["admin_sync_whatsapp_template('x', 'en', 'approved', null, null)", []],
  ['conversation_send($1, $2)', [w.conversation, 'hello']],
  ["conversation_send($1, $2, 'in_app', 'system')", [w.conversation, 'hello']],
  ["admin_moderation_mark($1, 'missed')", [message]],
  ["admin_moderation_decide($1, 'release')", [randomUUID()]],
  ["admin_open_chat_report($1, 'support', null)", [randomUUID()]],
  ["admin_set_chat_report_status($1, 'closed', 'a note here')", [randomUUID()]],
  ["admin_resolve_mistake_report($1, 'a note here')", [randomUUID()]],
  ["admin_open_conversation($1, 'support', null, null)", [w.conversation]],
  ["admin_open_review_message($1, 'support', null)", [randomUUID()]],
  ["admin_set_chat_view_limit(10, 'a reason here')", []],
  ['admin_message_request_buyer($1, $2)', [w.request, 'hello']],
  ['admin_get_request_buyer($1)', [w.request]],
  ["admin_save_desk_settings('x', '{}'::jsonb, 'x', 1, 1, 'x', true)", []],
  ["set_whatsapp_first_contact_settings(1, '{}'::jsonb)", []],
  ['set_chat_push_throttle_seconds(60)', []],
];

const snapshot = async (ctx, w) => (await ctx.admin.query(
  `select (select row_to_json(t) from public.threads t where t.id = $1) as thread,
          (select row_to_json(c) from public.conversations c where c.id = $2) as chat,
          (select count(*) from public.messages)::int as messages,
          (select count(*) from public.whatsapp_outbox)::int as outbox,
          (select count(*) from public.whatsapp_admin_actions)::int as desk_actions,
          (select count(*) from public.admin_thread_reads)::int as reads,
          (select count(*) from public.autopilot_runs)::int as autopilot,
          (select count(*) from public.moderation_verdict_marks)::int as marks,
          (select count(*) from public.canned_replies)::int as canned,
          (select count(*) from public.audit_log where action <> 'staff_read')::int as audit`,
  [w.thread, w.conversation],
)).rows[0];

export const tests = [
  {
    name: 'each function refuses the read-only admin, directly, and nothing changes',
    async run(ctx) {
      const readOnly = await createAdmin(ctx.admin, 'admin_readonly');
      const w = await seed(ctx);
      const message = (await ctx.admin.query('select id from public.messages where thread_id = $1 limit 1', [w.thread])).rows[0].id;
      const before = await snapshot(ctx, w);
      const allowed = [];
      for (const [fn, params] of actions(w, message)) {
        try {
          await call(ctx.as, readOnly, `select public.${fn}`, params);
          allowed.push(fn);
        } catch (e) {
          if (!REFUSED.test(e.message)) allowed.push(`${fn}: ${e.message}`);
        }
      }
      assert.deepEqual(allowed, []);

      // Writing the tables directly changes no row either.
      for (const [text, params] of [
        ["update public.threads set desk_status = 'resolved' where id = $1", [w.thread]],
        ["update public.whatsapp_templates set status = 'approved'", []],
        ["update public.canned_replies set title = 'x'", []],
        ['delete from public.canned_replies', []],
        ['insert into public.admin_thread_reads (thread_id, admin_id, last_read_seq) values ($1, auth.uid(), 1)', [w.thread]],
      ]) {
        const r = await call(ctx.as, readOnly, text, params).catch((e) => {
          assert.match(e.message, /permission denied|row-level security/);
          return { rowCount: 0 };
        });
        assert.equal(r.rowCount, 0, text);
      }
      assert.deepEqual(await snapshot(ctx, w), before);
    },
  },
  {
    name: 'support still marks read and writes into a chat, and the rollback lets read-only back in until reapplied',
    async run(ctx) {
      const support = await createAdmin(ctx.admin, 'admin_support');
      const readOnly = await createAdmin(ctx.admin, 'admin_readonly');
      const w = await seed(ctx);
      await call(ctx.as, support, 'select public.admin_whatsapp_mark_read($1, null)', [w.thread]);
      await call(ctx.as, support, 'select public.conversation_send($1, $2)', [w.conversation, 'hello']);
      const mark = () => call(ctx.as, readOnly, 'select public.admin_whatsapp_mark_read($1, null)', [w.thread]);
      await assert.rejects(mark, /read_only/);
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await mark();
      await ctx.admin.query(sql('migrations', '.sql'));
      await assert.rejects(mark, /read_only/);
    },
  },
];
