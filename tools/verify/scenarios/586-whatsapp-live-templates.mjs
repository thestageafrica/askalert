import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAdmin } from '../helpers.mjs';
import { clearTestCatalog } from '../p13x-fixtures.mjs';
import { send } from '../p40-fixtures.mjs';
import { answerCapture, waPhone } from '../wa-client.mjs';
export const title = 'WhatsApp templates: our texts are the live ones, values go by position, and a category Meta changed stops the template';

/** Other scenarios leave a catalogue of made-up services published. This one asks for a real service, so it puts the catalogue back first. */
export const setup = async (ctx) => {
  await clearTestCatalog(ctx.admin);
  return {};
};

const LIVE = 43;
const asService = async (ctx, sql, params) => (await ctx.as({ role: 'service_role' }, (c) => c.query(sql, params))).rows;
let boss;
const asAdmin = async (ctx, sql) => {
  boss ??= (await createAdmin(ctx.admin, 'admin_super')).userId;
  return (await ctx.as({ role: 'authenticated', sub: boss, aal: 'aal2' }, (c) => c.query(sql))).rows;
};
/** Someone who last wrote so many hours ago, with nothing else waiting to be sent. */
async function person(ctx, hoursAgo) {
  await ctx.admin.query('delete from public.whatsapp_outbox');
  return (await ctx.admin.query("insert into public.whatsapp_identities (phone_e164, phone_hash, opted_in_at, last_inbound_at) values ($1, $2, now(), timezone('utc', now()) - make_interval(hours => $3)) returning id",
    [`+23480${String(Math.floor(10000000 + Math.random() * 89999999))}`, randomUUID(), hoursAgo])).rows[0];
}
const page = async (ctx) => (await asAdmin(ctx, 'select public.admin_live_templates() as r'))[0].r;
const sync = async (ctx, rows, complete = true) => (await asService(ctx, 'select public.record_live_templates($1::jsonb, $2) as n', [JSON.stringify(rows), complete]))[0].n;
/** The live list as a sync would bring it, with our own buttons. */
const metaRows = async (ctx) => (await ctx.admin.query(`select l.name, l.language, l.category, l.status, l.body, coalesce(t.buttons, '[]'::jsonb) as buttons, l.variable_style, null as meta_template_id
  from public.whatsapp_live_templates l left join public.whatsapp_templates t on t.name = l.name order by 1`)).rows;
const status = async (ctx, name) => (await ctx.admin.query('select status, rejection_reason from public.whatsapp_templates where name = $1', [name])).rows[0];
async function queued(ctx, name, values, buttonValue) {
  const me = await person(ctx, 30);
  await ctx.admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, 'queued')", [me.id, `t:${randomUUID()}`,
    JSON.stringify({ kind: 'text', body: 'x', templateName: name, notificationEvent: 'e', templateValues: values, templateButtonValue: buttonValue })]);
  return send(ctx);
}

export const tests = [
  {
    name: 'the 33 templates the code uses have the live text and order; ten live ones are unknown to it; twenty of ours are not live yet',
    async run(ctx) {
      const got = await page(ctx);
      const rows = Object.entries(got.templates);
      const live = rows.filter(([, t]) => t.live_status);
      assert.equal(live.length, 33);
      assert.equal(live.length + got.unknown.length, LIVE);
      assert.deepEqual(live.filter(([, t]) => t.differs.length || t.our_body !== t.live_body).map(([n]) => n), []);
      assert.deepEqual(live.filter(([, t]) => t.category_differs).map(([n]) => n), ['askalert_account_link_reminder']);
      assert.match(got.templates.askalert_account_link_reminder.do_not_use, /category changed by Meta, do not use/);
      assert.deepEqual(rows.filter(([, t]) => !t.live_status).map(([n]) => n).sort(),
        ['askalert_booking_cancelled', 'askalert_booking_cancelled_vendor', 'askalert_booking_paid_buyer', 'askalert_booking_update', 'askalert_booking_update_vendor',
          'askalert_chat_media', 'askalert_chat_media_vendor', 'askalert_chat_message', 'askalert_chat_message_vendor',
          'askalert_inspection_fee_receipt_v2', 'askalert_plan_ended', 'askalert_plan_ended_vendor', 'askalert_plan_ending', 'askalert_plan_ending_vendor',
          'askalert_quotes_ready_v2', 'askalert_refund_update', 'askalert_request_saved', 'askalert_request_update', 'askalert_security_notice', 'askalert_vendor_lead_v2']);
      assert.equal(got.synced_at, null, 'nothing was synced: this is the copied list');
      assert.ok(got.unknown.some((t) => t.name === 'hello_world'));
    },
  },
  {
    name: 'each value goes to its place in the live text, with no parameter names',
    async run(ctx) {
      for (const [name, values, want] of [
        ['askalert_waiting_confirm', { name: 'Ada', request_ref: 'WA-1', saved_on: '12 Dec' }, ['WA-1', '12 Dec']],
        ['askalert_waiting_expired', { name: 'Ada', request_ref: 'WA-1', saved_on: '12 Dec' }, ['WA-1']],
        ['askalert_change_request', { service: 'S', amount: 'NGN 8', name: 'Ada', vendor_first_name: 'Chidi' }, ['Ada', 'Chidi', 'NGN 8', 'S']],
      ]) {
        await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name = $1", [name]);
        const [m] = await queued(ctx, name, values, randomUUID());
        assert.equal(m.template.name, name);
        const body = m.template.components.find((c) => c.type === 'body');
        assert.deepEqual(body.parameters, want.map((text) => ({ type: 'text', text })));
      }
    },
  },
  {
    name: 'the waiting messages carry the reference and the day it was saved; the reminder no longer uses the changed template',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      await answerCapture(phone, await phone.say('I need AC repair in Lekki'));
      const me = await phone.identity();
      const { id, request_ref: ref } = (await ctx.admin.query("update public.requests set created_at = '2026-12-12 10:00+00', waiting_expires_at = now() + interval '30 days' where whatsapp_identity_id = $1 returning id, request_ref", [me.id])).rows[0];
      await asService(ctx, "select public.request_waiting_message($1, 'waiting-confirm:t', 'b', 'askalert_waiting_confirm', 'waiting_confirm')", [id]);
      const v = (await ctx.admin.query("select payload -> 'templateValues' as v from public.whatsapp_outbox where idempotency_key = 'waiting-confirm:t'")).rows[0].v;
      assert.deepEqual([v.request_ref, v.saved_on], [ref, '12 Dec']);
      const morning = `${new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10)}T09:00:00Z`;
      await asService(ctx, 'select public.whatsapp_run_account_reminders($1)', [morning]);
      const key = (await ctx.admin.query("select payload, idempotency_key from public.whatsapp_outbox where idempotency_key like 'account-reminder:' || $1 || '%'", [me.id])).rows[0];
      assert.equal(key.payload.templateName, 'askalert_request_saved');
      // Once Meta approves the replacement, the real queued reminder fits it: the reference in the text, the one-time token on the button.
      await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name = 'askalert_request_saved'");
      await ctx.admin.query("update public.whatsapp_identities set last_inbound_at = now() - interval '3 days' where id = $1", [me.id]);
      await ctx.admin.query('delete from public.whatsapp_outbox where idempotency_key <> $1', [key.idempotency_key]);
      const [m] = await send(ctx);
      assert.deepEqual(m.template.components, [{ type: 'body', parameters: [{ type: 'text', text: ref }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: key.payload.templateButtonValue }] }]);
      await ctx.admin.query("update public.whatsapp_templates set status = 'draft' where name = 'askalert_request_saved'");
      await phone.close();
    },
  },
  {
    name: 'a category that differs from ours stops the template and is red in Health; when Meta changes it back it works again',
    async run(ctx) {
      const rows = await metaRows(ctx);
      assert.ok((await sync(ctx, rows)) >= 33);
      assert.equal((await status(ctx, 'askalert_payment_due')).status, 'approved');
      assert.deepEqual(await status(ctx, 'askalert_account_link_reminder'), { status: 'disabled', rejection_reason: 'category changed by Meta, do not use' });
      const health = async () => (await asService(ctx, 'select public.health_rows() as r'))[0].r.find((x) => x.area === 'whatsapp_templates');
      assert.deepEqual([(await health()).state, (await health()).details.length], ['green', 1], 'the retired one is listed, not a problem');
      await sync(ctx, rows.map((r) => (r.name === 'askalert_payment_due' ? { ...r, category: 'MARKETING' } : r)));
      assert.deepEqual(await status(ctx, 'askalert_payment_due'), { status: 'disabled', rejection_reason: 'category changed by Meta: marketing' });
      await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name = 'askalert_payment_due'");
      assert.equal((await status(ctx, 'askalert_payment_due')).status, 'disabled', 'nobody can switch it back on by hand');
      assert.equal((await queued(ctx, 'askalert_payment_due', { name: 'A', amount: 'N', service: 'S' }, randomUUID())).length, 0);
      const h = await health();
      assert.equal(h.state, 'red');
      assert.ok(h.details.some((d) => d.name === 'askalert_payment_due: marketing in Meta'));
      assert.equal((await page(ctx)).templates.askalert_payment_due.category_differs, true);
      await sync(ctx, rows);
      assert.equal((await status(ctx, 'askalert_payment_due')).status, 'approved');
    },
  },
  {
    name: 'a sync shows other texts and buttons; one gone from Meta is not live; part of a list or an empty one removes nothing',
    async run(ctx) {
      const rows = await metaRows(ctx);
      await sync(ctx, rows.map((r) => (r.name === 'askalert_payment_due' ? { ...r, body: 'New words {{1}} {{2}} {{3}}', buttons: [] } : r)));
      const t = (await page(ctx)).templates.askalert_payment_due;
      assert.deepEqual(t.differs, ['text', 'buttons']);
      const [m] = await queued(ctx, 'askalert_payment_due', { name: 'A', amount: 'N', service: 'S' });
      assert.deepEqual(m.template.components.map((c) => c.type), ['body'], 'no id for a button Meta does not have');
      await sync(ctx, rows.slice(0, 1), false);
      await sync(ctx, []);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.whatsapp_live_templates')).rows[0].n, LIVE);
      await sync(ctx, rows.filter((r) => r.name !== 'askalert_payment_due'));
      assert.equal((await status(ctx, 'askalert_payment_due')).status, 'draft');
      assert.equal((await page(ctx)).templates.askalert_payment_due.live_status, null);
      await sync(ctx, rows);
    },
  },
  {
    name: 'only staff read the list and only the service saves it; the migration comes off and goes on again',
    async run(ctx) {
      await assert.rejects(ctx.as({ role: 'authenticated', sub: randomUUID() }, (c) => c.query('select public.admin_live_templates()')), /not_authorised/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_live_templates()')), /permission denied/);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: randomUUID() }, (c) => c.query("select public.record_live_templates('[]', true)")), /permission denied/);
      assert.equal((await ctx.as({ role: 'authenticated', sub: randomUUID() }, (c) => c.query('select * from public.whatsapp_live_templates'))).rows.length, 0);
      const file = (kind, end, name = '499_whatsapp_live_templates') => readFileSync(join(import.meta.dirname, '..', '..', '..', 'supabase', kind, `20261211000${name}${end}`), 'utf8');
      await ctx.admin.query('begin');
      try {
        // The later migrations that changed the same functions come off first.
        for (const name of ['531_whatsapp_template_final_wording', '527_health_page_and_failure_notices']) await ctx.admin.query(file('rollbacks', '.down.sql', name));
        await ctx.admin.query(file('rollbacks', '.down.sql'));
        assert.equal((await ctx.admin.query("select body from public.whatsapp_templates where name = 'askalert_waiting_expired'")).rows[0].body.startsWith('Hi {{name}}'), true);
        await ctx.admin.query(file('migrations', '.sql'));
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
