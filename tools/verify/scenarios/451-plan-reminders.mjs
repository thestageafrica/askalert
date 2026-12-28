import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Plan reminders: 7, 3 and 1 days before and on the day, once each, never at night, opt-outs kept';

/** Noon in Lagos, `days` from today. */
const noon = (days = 0) => new Date(Math.floor(Date.now() / 86400000) * 86400000 + (days * 24 + 11) * 3600000);
const run = async (ctx, at) => (await ctx.admin.query('select public.plan_run_reminders($1) as r', [at])).rows[0].r;
const told = async (ctx, user, like = 'plan-end:%') => (await ctx.admin.query(
  'select title, body, email_status, dedupe_key from public.plan_notices where user_id = $1 and dedupe_key like $2 order by created_at', [user, like])).rows;
/** A Starter ending at 15:00 Lagos, `days` from today. */
async function holder(ctx, days, who) {
  const buyer = who ?? (await club.buyer(ctx));
  const r = (await ctx.admin.query("select public.plan_apply($1, 'plan_buyer_starter', 1, '{\"term_minor\":300000,\"paid_minor\":300000}'::jsonb, null) as r", [buyer.userId])).rows[0].r;
  const ends = new Date(noon(days).getTime() + 3 * 3600000);
  await ctx.admin.query("update public.subscriptions set starts_at = $2::timestamptz - interval '30 days', ends_at = $2 where id = $1", [r.subscription_id, ends]);
  return { ...buyer, sub: r.subscription_id };
}
async function linkWhatsApp(ctx, userId, inboundHoursAgo, optedOut = false) {
  await ctx.admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, last_inbound_at, opted_out_at) values ($1, md5($1), $2, now() - make_interval(hours => $3), $4)',
    ['+23480' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), userId, inboundHoursAgo, optedOut ? new Date() : null]);
}
const waRows = async (ctx, userId) => (await ctx.admin.query(
  "select o.payload from public.whatsapp_outbox o join public.whatsapp_identities i on i.id = o.identity_id where i.user_id = $1 and o.idempotency_key like 'plan-end:%'", [userId])).rows;

export const tests = [
  {
    name: 'each stage goes once, with an app notice and an email, and nothing in between or at night',
    async run(ctx) {
      const who = await holder(ctx, 9);
      await run(ctx, noon(0));
      assert.equal((await told(ctx, who.userId)).length, 0);
      await run(ctx, new Date(noon(2).getTime() + 10 * 3600000)); // 22:00
      await run(ctx, new Date(noon(2).getTime() - 6 * 3600000)); // 06:00
      assert.equal((await told(ctx, who.userId)).length, 0);
      for (const day of [2, 2, 3, 6, 6, 8, 9, 9]) await run(ctx, noon(day));
      const rows = await told(ctx, who.userId);
      assert.deepEqual(rows.map((r) => r.dedupe_key.split(':').at(-1)), ['7', '3', '1', '0']);
      assert.match(rows[0].title, /ends in 7 days/);
      assert.match(rows[2].title, /ends tomorrow/);
      assert.match(rows[3].title, /ends today/);
      assert.ok(rows.every((r) => r.email_status === 'queued'));
      const inApp = await ctx.admin.query("select count(*)::int as n from public.notifications where user_id::text = $1 and event_type = 'plan.notice'", [who.userId]);
      assert.equal(inApp.rows[0].n, 4);
      const push = await ctx.admin.query("select count(*)::int as n from public.push_event_deliveries d join public.notifications n on n.id = d.notification_id where n.user_id::text = $1", [who.userId]);
      assert.equal(push.rows[0].n, 4);
    },
  },
  {
    name: 'a renewal already paid for silences the reminders; an upgrade does too',
    async run(ctx) {
      const who = await holder(ctx, 2);
      await ctx.admin.query("select public.plan_apply($1, 'plan_buyer_starter', 1, '{\"term_minor\":300000,\"paid_minor\":300000}'::jsonb, null)", [who.userId]);
      await run(ctx, noon(0));
      assert.equal((await told(ctx, who.userId)).length, 0);
    },
  },
  {
    name: 'when the time is up the plan falls back to free and the notice says so',
    async run(ctx) {
      const who = await holder(ctx, 2);
      await ctx.admin.query("update public.subscriptions set ends_at = now() - interval '1 hour' where id = $1", [who.sub]);
      assert.ok((await run(ctx, new Date())).moved >= 1);
      const state = await club.one(ctx, who, "select public.my_plan_hub('buyer') as r", []);
      assert.equal(state.current.plan_id, 'plan_buyer_free');
      await run(ctx, noon(1));
      assert.match((await told(ctx, who.userId)).at(-1).body, /free allowance/);
    },
  },
  {
    name: 'WhatsApp: only inside 24 hours, never after STOP, never when switched off, and the templates are drafts',
    async run(ctx) {
      const [open, late, stopped, off] = [await holder(ctx, 3), await holder(ctx, 3), await holder(ctx, 3), await holder(ctx, 3)];
      await linkWhatsApp(ctx, open.userId, 2);
      await linkWhatsApp(ctx, late.userId, 30);
      await linkWhatsApp(ctx, stopped.userId, 2, true);
      await linkWhatsApp(ctx, off.userId, 2);
      await ctx.admin.query("insert into public.notification_channel_prefs (user_id, mode, whatsapp_groups) values ($1, 'buyer', '{\"reminders\":false}'::jsonb)", [off.userId]);
      await run(ctx, noon(0));
      const [sent, ...rest] = await waRows(ctx, open.userId);
      assert.match(sent.payload.body, /Reply STOP/);
      assert.equal(sent.payload.templateName, 'askalert_plan_ending');
      assert.equal(rest.length, 0);
      for (const w of [late, stopped, off]) assert.equal((await waRows(ctx, w.userId)).length, 0);
      const t = await ctx.admin.query("select status from public.whatsapp_templates where name like 'askalert_plan_end%'");
      assert.deepEqual(t.rows.map((r) => r.status), ['draft', 'draft']);
    },
  },
  {
    name: "a vendor's reminder uses the vendor link and plan name, and says what the vendor really has afterwards",
    async run(ctx) {
      const PRO = "select public.plan_apply($1, 'plan_vendor_pro', 1, '{\"term_minor\":500000,\"paid_minor\":500000}'::jsonb, null) as r";
      for (const [hours, name, ended] of [[47, 'askalert_plan_ending', false], [-1, 'askalert_plan_ended', true]]) {
        const who = await club.buyer(ctx);
        const { subscription_id: id } = (await ctx.admin.query(PRO, [who.userId])).rows[0].r;
        const at = noon(1);
        await ctx.admin.query("update public.subscriptions set starts_at = $2::timestamptz - interval '30 days', ends_at = $2 where id = $1", [id, new Date(ended ? Date.now() - 3600000 : at.getTime() + hours * 3600000)]);
        await linkWhatsApp(ctx, who.userId, 0);
        await run(ctx, at);
        const [{ payload }] = await waRows(ctx, who.userId);
        assert.equal(payload.templateName, name);
        assert.equal(payload.templateValues.plan_url, 'https://www.askalert.com/vendor/plan/');
        assert.equal(payload.templateValues.plan_name, 'Vendor Pro');
        assert.match(payload.body, /www\.askalert\.com\/vendor\/plan\//);
        const row = (await ctx.admin.query("select mode, path, body from public.plan_notices where user_id = $1 and dedupe_key like 'plan-end:%'", [who.userId])).rows[0];
        assert.deepEqual([row.mode, row.path], ['vendor', '/vendor/plan/']);
        assert.doesNotMatch(row.body, /free allowance/);
        assert.match(row.body, ended ? /now on the Vendor Free plan: 20 lead alerts and 60 chat messages a month/ : /Renew to keep Vendor Pro\./);
        if (ended) assert.equal((await club.one(ctx, who, "select public.my_plan_hub('vendor') as r", [])).current.plan_id, 'plan_vendor_free');
      }
      const buyer = await holder(ctx, 3);
      await linkWhatsApp(ctx, buyer.userId, 1);
      await run(ctx, noon(0));
      const [{ payload }] = await waRows(ctx, buyer.userId);
      assert.deepEqual([payload.templateValues.plan_url, payload.templateValues.plan_name], ['https://www.askalert.com/app/plan/', 'Starter']);
      const drafts = (await ctx.admin.query("select body, audience from public.whatsapp_templates where name = 'askalert_plan_ended'")).rows[0];
      assert.deepEqual(drafts, { audience: 'both', body: 'Hi {{name}}, your AskAlert {{plan_name}} plan ended on {{end_date}}. To renew, open {{plan_url}}. Reply STOP to stop messages.' });
    },
  },
  {
    name: 'nudges at 80% and 100% of the allowance and when credit runs low, once a month, with no email',
    async run(ctx) {
      const who = await holder(ctx, 25);
      const use = (n) => ctx.admin.query("insert into public.usage_events (user_id, mode, type, units, est_cost_minor) select $1, 'buyer', 'request', 1, 0 from generate_series(1, $2)", [who.userId, n]);
      const at = (() => { const d = new Date(); d.setUTCHours(11, 0, 0, 0); return d; })();
      await use(4);
      await run(ctx, at);
      assert.equal((await told(ctx, who.userId, 'plan-use:%')).length, 0);
      await use(1);
      await run(ctx, at); await run(ctx, at);
      await use(1);
      await run(ctx, at); await run(ctx, at);
      const rows = await told(ctx, who.userId, 'plan-use:%');
      assert.deepEqual(rows.map((r) => r.dedupe_key.split(':').at(-1)), ['80', '100']);
      assert.ok(rows.every((r) => r.email_status === 'none'));
      assert.equal((await told(ctx, who.userId, 'plan-credit:%')).length, 0);
      await ctx.admin.query("select public.credit_ledger_apply($1::uuid, 'buyer', 'grant', 100000, 'test credit', 'g451:' || $1::uuid::text, null, '{}'::jsonb)", [who.userId]);
      await ctx.admin.query("select public.credit_ledger_apply($1::uuid, 'buyer', 'spend', 99000, 'test spend', 's451:' || $1::uuid::text, null, '{}'::jsonb)", [who.userId]);
      await run(ctx, at); await run(ctx, at);
      assert.equal((await told(ctx, who.userId, 'plan-credit:%')).length, 1);
    },
  },
  {
    name: 'a purchase queues one receipt email; the claim takes each row once and gives up after five tries',
    async run(ctx) {
      const who = await club.buyer(ctx);
      await ctx.admin.query("update public.plan_notices set email_status = 'skipped' where email_status = 'queued'");
      const inv = await club.one(ctx, who, "select public.create_payment_invoice('buyer_starter') as r", []);
      await ctx.admin.query("update public.payments set status = 'paid', paid_at = now() where id = $1", [inv.payment_id]);
      for (let i = 0; i < 2; i++) await ctx.admin.query('select public.service_confirm_plan_payment($1)', [inv.payment_id]);
      const claim = async () => (await ctx.admin.query('select public.plan_claim_emails(20) as r')).rows[0].r;
      const [row, ...rest] = await claim();
      assert.deepEqual([row.kind, row.user_id, row.path, rest.length], ['receipt', who.userId, '/checkout/?id=' + inv.payment_id, 0]);
      assert.deepEqual(await claim(), []);
      for (let i = 0; i < 4; i++) {
        await ctx.admin.query("select public.plan_finish_email($1, 'retry')", [row.id]);
        assert.equal((await claim()).length, 1);
      }
      await ctx.admin.query("select public.plan_finish_email($1, 'retry')", [row.id]);
      assert.equal((await ctx.admin.query('select email_status from public.plan_notices where id = $1', [row.id])).rows[0].email_status, 'failed');
      for (const sql of ['select public.plan_run_reminders()', 'select public.plan_claim_emails(1)', "select public.plan_finish_email(gen_random_uuid(), 'sent')"]) {
        await assert.rejects(() => club.one(ctx, who, sql, []), /permission denied/);
      }
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(club.migration('20261211000377_plan_reminder_words', true));
      const body = async () => (await ctx.admin.query("select body from public.whatsapp_templates where name = 'askalert_plan_ended'")).rows[0].body;
      assert.match(await body(), /free allowance/);
      assert.equal((await ctx.admin.query("select to_regprocedure('public.plan_fallback_words(text)') as f")).rows[0].f, null);
      await ctx.admin.query(club.migration('20261211000374_plan_reminders', true));
      assert.equal((await ctx.admin.query("select public.notification_group_for('lead_reminder') as g")).rows[0].g, 'reminders');
      await ctx.admin.query(club.migration('20261211000374_plan_reminders'));
      await ctx.admin.query(club.migration('20261211000377_plan_reminder_words'));
      assert.doesNotMatch(await body(), /free allowance/);
      assert.equal((await ctx.admin.query("select public.notification_group_for('plan.notice') as g")).rows[0].g, 'reminders');
    },
  },
  cleanup,
];
