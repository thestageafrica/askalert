import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { asStaff, chat, one, refused } from '../p41-fixtures.mjs';
export const title = 'A chat report reaches the staff queue; staff can warn, pause the chat or dismiss, each recorded; several people raise a flag';

const list = async (ctx, who) => one(asStaff(ctx, who, "select public.admin_list_chat_reports('open') as r"));
const act = (ctx, who, id, action, note = 'Checked the chat', days = null) => one(asStaff(ctx, who, 'select public.admin_chat_report_action($1, $2, $3, $4) as r', [id, action, note, days]));
const audits = async (ctx, id) => (await ctx.admin.query("select action from public.audit_log where record_id = $1 and action like 'chat_person_%' order by created_at", [id])).rows.map((r) => r.action);

export const tests = [
  {
    name: 'a report arrives with its reason, the note without contact details, and who it is about; the other side is not told',
    async run(ctx) {
      const c = await chat(ctx);
      const before = (await ctx.admin.query('select count(*)::int as n from public.notifications where user_id = $1', [c.vendorUser])).rows[0].n;
      const { report_id: id } = await c.report('buyer', 'scam', 'He asked me to pay to 08031234567 or me@example.com');
      const support = await createAdmin(ctx.admin, 'admin_support');
      const row = (await list(ctx, support)).find((r) => r.id === id);
      assert.deepEqual([row.category, row.source, row.reporter_role, row.reported_role, row.reported_has_account, row.people_count, row.warnings, row.chat_paused_until], ['scam', 'app', 'buyer', 'vendor', true, 1, 0, null]);
      assert.ok(row.reported_business);
      const stored = (await ctx.admin.query('select reason from public.conversation_abuse_reports where id = $1', [id])).rows[0].reason;
      assert.doesNotMatch(stored, /08031234567|me@example/);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.notifications where user_id = $1', [c.vendorUser])).rows[0].n, before);
      // The chat stays open, and reports cannot be written past the function.
      assert.equal(await c.state('vendor'), 'open');
      await refused(c.as('buyer', "insert into public.conversation_abuse_reports (conversation_id, reporter_user_id, reason) values ($1, $2, 'x')", [c.conversationId, c.buyerUser]), 'permission denied');
    },
  },
  {
    name: 'support and operations can warn, pause and lift, each with a note and each recorded; read-only and finance cannot',
    async run(ctx) {
      const c = await chat(ctx);
      const { report_id: id } = await c.report('buyer', 'harassment');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const support = await createAdmin(ctx.admin, 'admin_support');
      for (const role of ['admin_readonly', 'admin_finance']) await refused(act(ctx, await createAdmin(ctx.admin, role), id, 'warn'), 'permission_denied');
      await refused(c.as('vendor', "select public.admin_chat_report_action($1, 'lift', 'x')", [id]), 'permission_denied');
      await refused(act(ctx, support, id, 'warn', '  '), 'note_required');
      await refused(act(ctx, support, id, 'lift'), 'not_paused');

      await act(ctx, support, id, 'warn');
      const told = async (type) => (await ctx.admin.query('select body, url from public.notifications where user_id = $1 and event_type = $2', [c.vendorUser, type])).rows;
      assert.equal((await told('chat_warning')).length, 1);
      assert.doesNotMatch((await told('chat_warning'))[0].body, /Checked the chat|buyer|report/i);

      await act(ctx, ops, id, 'restrict', 'Second time', 3);
      assert.equal(await c.state('vendor'), 'paused');
      await refused(c.say('vendor', 'Hello'), 'chat_sender_paused');
      assert.equal((await c.say('buyer', 'Hello')).ok, true);
      assert.match((await told('chat_restricted'))[0].body, /Your bookings, payments and refunds continue/);
      const row = (await list(ctx, support)).find((r) => r.id === id);
      assert.equal(row.warnings, 1);
      assert.ok(row.chat_paused_until);
      await act(ctx, support, id, 'lift');
      assert.equal(await c.state('vendor'), 'open');
      assert.deepEqual(await audits(ctx, id), ['chat_person_warned', 'chat_person_paused', 'chat_person_pause_lifted']);

      await asStaff(ctx, support, "select public.admin_set_chat_report_status($1, 'dismissed', 'No breach found')", [id]);
      assert.equal((await list(ctx, support)).some((r) => r.id === id), false);
    },
  },
  {
    name: 'the pause ends by itself, and its usual length is a setting',
    async run(ctx) {
      const c = await chat(ctx);
      const { report_id: id } = await c.report('vendor', 'spam');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      await ctx.admin.query("update public.price_settings set value_minor = 2 where key = 'chat_restrict_days'");
      const hours = (new Date((await act(ctx, ops, id, 'restrict')).until) - Date.now()) / 3600_000;
      assert.ok(Math.abs(hours - 48) < 1, String(hours));
      await ctx.admin.query("update public.price_settings set value_minor = 7 where key = 'chat_restrict_days'");
      assert.equal(await c.state('buyer'), 'paused');
      await ctx.admin.query("update public.chat_restrictions set until = now() - interval '1 second' where report_id = $1", [id]);
      assert.equal(await c.state('buyer'), 'open');
    },
  },
  {
    name: 'blocks and reports from three different people put one flag in the queue; after it is closed only new ones count',
    async run(ctx) {
      const target = await chat(ctx);
      const others = [await chat(ctx), await chat(ctx), await chat(ctx)];
      // Three buyers who all talk to one vendor.
      for (const o of others) await ctx.admin.query("update public.conversation_participants set vendor_profile_id = $2, user_id = null where conversation_id = $1 and role = 'vendor'", [o.conversationId, target.vendor.profileId]);
      const flags = async () => (await ctx.admin.query("select * from public.conversation_abuse_reports where source = 'auto' and reported_key = $1", [`u:${target.vendorUser}`])).rows;
      await others[0].block('buyer');
      await others[0].report('buyer');
      await others[1].report('buyer');
      assert.equal((await flags()).length, 0, 'two people are not three');
      await others[2].block('buyer');
      const [flag] = await flags();
      assert.match(flag.reason, /^Blocked or reported by 3 different people in the last 30 days\.$/);
      const support = await createAdmin(ctx.admin, 'admin_support');
      assert.equal((await list(ctx, support)).find((r) => r.id === flag.id).people_count, 3);
      await target.report('buyer');
      assert.equal((await flags()).length, 1, 'one open flag at a time');
      await asStaff(ctx, support, "select public.admin_set_chat_report_status($1, 'resolved', 'Spoke to the vendor')", [flag.id]);
      await target.block('buyer');
      assert.equal((await flags()).length, 1);
    },
  },
  {
    name: 'one person can send only so many reports in a day, and the number is a setting',
    async run(ctx) {
      const c = await chat(ctx);
      await ctx.admin.query("update public.price_settings set value_minor = 1 where key = 'chat_reports_per_day'");
      await c.report('buyer');
      await refused(c.report('buyer'), 'rate_limited');
      await ctx.admin.query("update public.price_settings set value_minor = 10 where key = 'chat_reports_per_day'");
    },
  },
];
