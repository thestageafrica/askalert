import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bookingWorld, send, sendBooking } from '../p40-fixtures.mjs';
export const title = 'WhatsApp templates: the final wording, vendor copies, and a new template takes over from the live one only when Meta approved it';

export const ownDatabase = true;
const FILE = '20261211000531_whatsapp_template_final_wording';
const DRAFTS = ['askalert_request_saved', 'askalert_plan_ending', 'askalert_plan_ended', 'askalert_vendor_lead_v2', 'askalert_booking_paid_buyer', 'askalert_quotes_ready_v2',
  'askalert_inspection_fee_receipt_v2', 'askalert_chat_message', 'askalert_chat_media', 'askalert_booking_update', 'askalert_booking_cancelled', 'askalert_refund_update',
  'askalert_request_update', 'askalert_security_notice'];
const COPIES = { plan_ending: '/vendor/plan/', plan_ended: '/vendor/plan/', chat_message: '/vendor/chat/open/?id={{1}}', chat_media: '/vendor/chat/open/?id={{1}}',
  booking_update: '/vendor/bookings/detail/?id={{1}}', booking_cancelled: '/vendor/bookings/detail/?id={{1}}' };
const rows = async (ctx) => Object.fromEntries((await ctx.admin.query("select * from public.whatsapp_templates where language_code = 'en'")).rows.map((r) => [r.name, r]));
/** As Admin, Sync now would set it. */
const approve = async (ctx, name, status = 'approved') => {
  await ctx.admin.query(`insert into public.whatsapp_live_templates (name, language, category, status, buttons) select name, 'en', category, $2, buttons from public.whatsapp_templates where name = $1
    on conflict (name, language) do update set status = excluded.status`, [name, status]);
  await ctx.admin.query('update public.whatsapp_templates set status = $2 where name = $1', [name, status]);
};
const later = (ctx) => ctx.admin.query("update public.whatsapp_identities set last_inbound_at = now() - interval '3 days'");
const words = (m) => m.template.components.find((c) => c.type === 'body').parameters.map((p) => p.text);
const button = (m) => m.template.components.find((c) => c.type === 'button')?.parameters[0].text ?? null;

export const setup = async (ctx) => {
  // The ones that are live today.
  for (const name of ['askalert_booking_confirmed', 'askalert_inspection_fee_receipt', 'askalert_quotes_ready', 'askalert_vendor_lead']) await approve(ctx, name);
  return { x: await bookingWorld(ctx) };
};
/** What was sent, or why nothing was. */
async function delivered(ctx) {
  // A number with no plan of its own: what a plan includes is checked in other files.
  const owners = (await ctx.admin.query('select id, user_id from public.whatsapp_identities where user_id is not null')).rows;
  await ctx.admin.query('update public.whatsapp_identities set user_id = null');
  const sent = await send(ctx);
  for (const o of owners) await ctx.admin.query('update public.whatsapp_identities set user_id = $2 where id = $1', [o.id, o.user_id]);
  if (!sent.length) throw new Error(`nothing sent: ${JSON.stringify((await ctx.admin.query('select status, error_code, payload from public.whatsapp_outbox')).rows)}`);
  return sent;
}

async function booking(ctx, x, event) {
  await later(ctx);
  await ctx.admin.query('delete from public.whatsapp_outbox');
  await sendBooking(ctx, x, event);
  // Only the buyer's.
  await ctx.admin.query('delete from public.whatsapp_outbox where identity_id <> $1', [x.buyerPhone]);
  await ctx.admin.query('update public.whatsapp_outbox set not_before = null');
  return delivered(ctx);
}

export const tests = [
  {
    name: 'twenty drafts: no link and no STOP line in the text, one of our own addresses on the button, and a sample for every value',
    async run(ctx) {
      const t = await rows(ctx);
      const names = [...DRAFTS, ...Object.keys(COPIES).map((n) => `askalert_${n}_vendor`)];
      assert.equal(names.length, 20);
      for (const name of names) {
        const r = t[name];
        assert.ok(r, name);
        assert.equal(r.status, 'draft', name);
        assert.doesNotMatch(r.body, /https?:|Reply STOP/, name);
        const used = [...r.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
        assert.deepEqual(used, r.variable_names, `${name}: the values are in the order of the text`);
        assert.deepEqual(Object.keys(r.example_values).sort(), [...used].sort(), name);
        for (const b of r.buttons) if (b.type === 'url') assert.match(b.url, /^https:\/\/www\.askalert\.com\/[a-z/-]+(\?(id|token)=\{\{1\}\})?$/, name);
      }
    },
  },
  {
    name: 'each vendor copy has the same words and values as the buyer one, and opens a vendor page',
    async run(ctx) {
      const t = await rows(ctx);
      for (const [name, path] of Object.entries(COPIES)) {
        const buyer = t[`askalert_${name}`];
        const vendor = t[`askalert_${name}_vendor`];
        assert.deepEqual([vendor.body, vendor.variable_names, vendor.audience], [buyer.body, buyer.variable_names, 'vendor'], name);
        assert.equal(vendor.buttons[0].url, `https://www.askalert.com${path}`);
        assert.match(buyer.buttons[0].url, /askalert\.com\/app\//);
      }
    },
  },
  {
    name: 'the paid job: the live template until Meta approves the new one, then the new one, and the old one again if Meta stops it',
    async run({ x, ...ctx }) {
      const event = 'service_payment_applied';
      const [old] = await booking(ctx, x, event);
      assert.equal(old.template.name, 'askalert_booking_confirmed');
      assert.equal(words(old).length, 4);
      // Approved in our list only: Meta has not got it.
      await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name = 'askalert_booking_paid_buyer'");
      assert.equal((await booking(ctx, x, event))[0].template.name, 'askalert_booking_confirmed');
      await approve(ctx, 'askalert_booking_paid_buyer');
      const [fresh] = await booking(ctx, x, event);
      assert.equal(fresh.template.name, 'askalert_booking_paid_buyer');
      assert.equal(words(fresh).length, 3);
      assert.match(words(fresh)[2], /^BK-[0-9A-F]{6}$/);
      assert.match(button(fresh), /^[0-9a-f-]{36}$/);
      await approve(ctx, 'askalert_booking_paid_buyer', 'paused');
      assert.equal((await booking(ctx, x, event))[0].template.name, 'askalert_booking_confirmed');
    },
  },
  {
    name: 'the inspection fee receipt says "to be agreed with the vendor" when no time is set',
    async run({ x, ...ctx }) {
      await approve(ctx, 'askalert_inspection_fee_receipt_v2');
      const [m] = await booking(ctx, x, 'inspection_fee_paid');
      assert.equal(m.template.name, 'askalert_inspection_fee_receipt_v2');
      assert.equal(words(m).length, 6);
      assert.equal(words(m)[5], 'to be agreed with the vendor');
    },
  },
  {
    name: 'quotes ready and a new lead move to the new template, with two and four values',
    async run({ x, ...ctx }) {
      const id = randomUUID();
      const go = async (payload) => {
        await later(ctx);
        await ctx.admin.query('delete from public.whatsapp_outbox');
        await ctx.admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, 'queued')", [x.buyerPhone, `t:${randomUUID()}`, JSON.stringify(payload)]);
        return (await delivered(ctx))[0];
      };
      const quotes = { kind: 'template', notificationEvent: 'quotes_ready', templateName: 'askalert_quotes_ready', templateValues: { name: 'Ada', count: '3', request_ref: 'WA-1' }, templateButtonValue: id };
      const lead = { kind: 'template', notificationEvent: 'lead_alert', templateName: 'askalert_vendor_lead', templateValues: { lead_ref: 'L-1', service: 'catering', quantity_text: '2 units', location: 'Lekki' } };
      assert.equal((await go(quotes)).template.name, 'askalert_quotes_ready');
      assert.equal((await go(lead)).template.name, 'askalert_vendor_lead');
      await approve(ctx, 'askalert_quotes_ready_v2');
      await approve(ctx, 'askalert_vendor_lead_v2');
      const q = await go(quotes);
      assert.deepEqual([q.template.name, words(q), button(q)], ['askalert_quotes_ready_v2', ['Ada', 'WA-1'], id]);
      const l = await go(lead);
      assert.deepEqual([l.template.name, words(l), button(l)], ['askalert_vendor_lead_v2', ['L-1', 'catering', '2 units', 'Lekki'], null]);
    },
  },
  {
    name: 'the rollback puts the old texts and functions back, and the migration applies again',
    async run(ctx) {
      const sql = (dir, end) => readFileSync(join(import.meta.dirname, '../../../supabase', dir, `${FILE}${end}`), 'utf8');
      const fns = async () => (await ctx.admin.query(`select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.proname)) as h from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('plan_tell_whatsapp', 'whatsapp_run_account_reminders', 'chat_media_template', 'request_enqueue_vendor_lead_whatsapp_pre110')`)).rows[0].h;
      const after = await fns();
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.notEqual(await fns(), after);
      const old = await rows(ctx);
      assert.equal('askalert_vendor_lead_v2' in old, false);
      assert.match(old.askalert_plan_ended.body, /\{\{plan_url\}\}/);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal(await fns(), after);
    },
  },
];
