import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assignHighRequestPlan } from '../helpers.mjs';
import { bookingWorld, loadJob, outbox, phone, quiet, send, sendBooking } from '../p40-fixtures.mjs';
export const title = 'Every WhatsApp template button opens the page it talks about, with an id and nothing personal; no notice promises WhatsApp without sending it';

const repo = join(import.meta.dirname, '..', '..', '..');
const REQUEST = '/app/request/open/?id={{1}}';
const JOB = '/vendor/bookings/detail/?id={{1}}';
const PAYOUT = '/vendor/account/payout/';
const CHAT = '/app/chat/open/?id={{1}}';
const VENDOR_CHAT = '/vendor/chat/open/?id={{1}}';
/** The page each button must open. */
const PAGES = {
  askalert_balance_due: REQUEST, askalert_bank_changed: PAYOUT, askalert_bank_review_result: PAYOUT, askalert_booking_confirmed: REQUEST,
  askalert_change_request: REQUEST, askalert_claim_update: '/app/disputes/', askalert_inspection_choice: REQUEST,
  askalert_inspection_choice_vendor: JOB, askalert_inspection_fee_receipt: REQUEST, askalert_inspection_quote_ready: REQUEST,
  askalert_inspection_reminder: REQUEST, askalert_inspection_reminder_vendor: JOB, askalert_inspection_scheduled: REQUEST,
  askalert_job_done_confirm: REQUEST, askalert_job_price_ready: REQUEST, askalert_job_price_ready_vendor: JOB, askalert_payment_due: REQUEST,
  askalert_payment_received_vendor: JOB, askalert_payment_update: REQUEST, askalert_quotes_ready: REQUEST, askalert_request_expired: REQUEST,
  askalert_request_received: REQUEST, askalert_review_request: '/app/request/done/?id={{1}}', askalert_signin_link: '/app/account/',
  askalert_vendor_offer: REQUEST, askalert_visit_late_buyer: REQUEST, askalert_visit_late_vendor: JOB, askalert_visit_photo_ready: REQUEST,
  // From 531. The claim link is the one that needs its one-time token.
  askalert_booking_cancelled: REQUEST, askalert_booking_cancelled_vendor: JOB, askalert_booking_paid_buyer: REQUEST,
  askalert_booking_update: REQUEST, askalert_booking_update_vendor: JOB, askalert_chat_media: CHAT, askalert_chat_media_vendor: VENDOR_CHAT,
  askalert_chat_message: CHAT, askalert_chat_message_vendor: VENDOR_CHAT, askalert_inspection_fee_receipt_v2: REQUEST,
  askalert_plan_ended: '/app/plan/', askalert_plan_ended_vendor: '/vendor/plan/', askalert_plan_ending: '/app/plan/',
  askalert_plan_ending_vendor: '/vendor/plan/', askalert_quotes_ready_v2: REQUEST, askalert_refund_update: REQUEST,
  askalert_request_saved: '/auth/claim/?token={{1}}', askalert_request_update: REQUEST, askalert_security_notice: '/auth/forgot-password/',
};
/** A security notice goes to either side: both use the same sign-in pages. */
const BOTH = ['askalert_security_notice'];
const REMOVED = ['quote_accepted', 'vendor_lead_reminder', 'vendor_lead_digest', 'payout_sent', 'account_verified', 'vendor_approved', 'vendor_needs_info',
  'vendor_document_expiring', 'plug_reward_earned', 'plug_reward_earned_vendor'].map((n) => `askalert_${n}`);

export const tests = [
  {
    name: 'each registered button has its expected page, the page exists in the web app, and the audience matches the side',
    async run({ admin }) {
      const rows = (await admin.query("select name, audience, buttons from public.whatsapp_templates where buttons::text like '%\"url\"%' order by name")).rows;
      assert.deepEqual(Object.fromEntries(rows.map((r) => [r.name, r.buttons.find((b) => b.type === 'url').url])),
        Object.fromEntries(Object.entries(PAGES).map(([n, p]) => [n, `https://www.askalert.com${p}`])));
      for (const r of rows) {
        const path = PAGES[r.name].split('?')[0];
        assert.ok(existsSync(join(repo, 'apps/web/src/app', path, 'page.tsx')), path);
        assert.equal(r.audience, BOTH.includes(r.name) ? 'both' : path.startsWith('/vendor/') ? 'vendor' : 'buyer', r.name);
      }
    },
  },
  {
    name: 'booking templates carry the request id for the buyer and the booking id for the vendor; without an id nothing is sent',
    async run(ctx) {
      await ctx.admin.query('delete from public.whatsapp_outbox');
      const x = await bookingWorld(ctx);
      const requestId = (await ctx.admin.query('select m.request_id as id from public.bookings b join public.missions m on m.id = b.mission_id where b.id = $1', [x.bookingId])).rows[0].id;
      await quiet(ctx, x.w.buyer, false);
      await quiet(ctx, x.vendor.userId, false);
      await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name in ('askalert_payment_received_vendor', 'askalert_inspection_fee_receipt')");
      await assignHighRequestPlan(ctx.admin, x.w.buyer);
      await sendBooking(ctx, x, 'inspection_fee_paid');
      await ctx.admin.query("update public.whatsapp_identities set last_inbound_at = now() - interval '30 hours'");
      const sent = await send(ctx);
      const link = (name) => sent.find((m) => m.template?.name === name).template.components.find((c) => c.type === 'button').parameters[0].text;
      assert.equal(link('askalert_inspection_fee_receipt'), requestId);
      assert.equal(link('askalert_payment_received_vendor'), x.bookingId);

      const [old] = await outbox(ctx, x.vendorPhone);
      delete old.payload.templateButtonValue;
      await ctx.admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, 'queued')", [x.vendorPhone, `t:${randomUUID()}`, JSON.stringify(old.payload)]);
      assert.equal((await send(ctx)).length, 0);
      assert.equal((await outbox(ctx, x.vendorPhone)).at(-1).error, 'no_template');
      await ctx.admin.query("update public.whatsapp_templates set status = 'draft' where status = 'approved'");
    },
  },
  {
    name: 'a vendor is never sent a template that opens a buyer page, whatever the switch says',
    async run() {
      const { bookingTemplateFor } = await loadJob('whatsapp-outbound-bundle.js');
      for (const kind of ['inspection_choice', 'job_price_ready', 'inspection_reminder', 'visit_late', 'booking_paid']) {
        for (const flags of [null, { [`askalert_${kind}_vendor`]: true }]) {
          const t = bookingTemplateFor(kind, 'vendor', flags);
          if (t) assert.ok(PAGES[t.name].startsWith('/vendor/'), t.name);
        }
      }
    },
  },
  {
    name: 'a pressed booking button that can no longer be used answers with the page of the person who pressed it',
    async run(ctx) {
      const x = await bookingWorld(ctx);
      const press = async (user) => (await ctx.as({ role: 'service_role' }, (c) => c.query("select public.booking_wa_apply($1, $2, 'reschedule', -1, $3) as r", [user, x.bookingId, randomUUID()]))).rows[0].r;
      assert.equal((await press(x.vendor.userId)).page, `/vendor/bookings/detail/?id=${x.bookingId}`);
      assert.match((await press(x.w.buyer)).page, /^\/app\/request\/open\/\?id=[0-9a-f-]{36}$/);
      assert.equal((await press(randomUUID())).page, undefined);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: x.w.buyer }, (c) => c.query("select public.booking_wa_apply($1, $2, 'reschedule', 1, 'x')", [x.w.buyer, x.bookingId])), /permission denied/);
    },
  },
  {
    name: 'the quotes notice links to its request, and typed messages send people to the plan, sign-in or sign-up page they mention',
    async run(ctx) {
      const { buyerQuoteOutboxPayload } = await loadJob('whatsapp-outbound-bundle.js');
      const requestId = randomUUID();
      const payload = buyerQuoteOutboxPayload({ requestId, deliveryId: 'd', mode: 'template', body: '', templateValues: { name: 'Ada', count: '2', request_ref: 'WA-1' }, compareUrl: 'x' });
      await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name = 'askalert_quotes_ready'");
      await ctx.admin.query('delete from public.whatsapp_outbox');
      await ctx.admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, 'queued')", [await phone(ctx, null, 30), `q:${requestId}`, JSON.stringify(payload)]);
      const [message] = await send(ctx);
      assert.equal(message.template.components[1].parameters[0].text, requestId);
      await ctx.admin.query("update public.whatsapp_templates set status = 'draft' where name = 'askalert_quotes_ready'");
      const source = ['entitlement-gate.ts', 'process-job.ts'].map((f) => readFileSync(join(repo, 'packages/whatsapp-inbound/src', f), 'utf8')).join('\n');
      assert.doesNotMatch(source, /\$\{(site|cleanSite|siteUrl)\}\/(app|vendor)\/`/);
      assert.match(source, /see the plans: \$\{site\}\/app\/plan\//);
    },
  },
  {
    name: 'no notice names WhatsApp as a channel, and the templates nothing sends are gone from the registry and the code',
    async run({ admin }) {
      assert.deepEqual((await admin.query("select event_key from public.notification_templates where channels ? 'whatsapp' or wa_template is not null")).rows, []);
      assert.equal((await admin.query('select 1 from public.whatsapp_templates where name = any($1)', [REMOVED])).rowCount, 0);
      const types = readFileSync(join(repo, 'packages/channels/src/whatsapp/templates/types.ts'), 'utf8');
      for (const name of REMOVED) assert.ok(!types.includes(`'${name}'`), name);
    },
  },
  {
    name: 'no registered text starts or ends with a variable, puts two together, sells, or shows a budget or commission',
    async run({ admin }) {
      for (const t of (await admin.query('select name, body, variable_names, example_values from public.whatsapp_templates')).rows) {
        assert.doesNotMatch(t.body, /^\s*\{\{|\}\}[\s.!?]*$/, t.name);
        assert.doesNotMatch(t.body, /\}\}\s*\{\{/, t.name);
        assert.doesNotMatch(t.body, /\b(offer|discount|free|deal|promo|save|win|escrow|hold|held|protected|staged|budget|commission)\b/i, t.name);
        assert.deepEqual([...new Set([...t.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))].sort(), [...t.variable_names].sort(), t.name);
        assert.ok(t.variable_names.every((v) => String(t.example_values[v] ?? '').length > 0), t.name);
      }
    },
  },
  {
    name: 'the rollback puts everything back',
    async run({ admin }) {
      const read = (name) => (kind, end) => readFileSync(join(repo, `supabase/${kind}/${name}${end}`), 'utf8');
      const sql = read('20261211000435_whatsapp_links_and_promises');
      // 499 set these texts to the live ones after 435, 527 and 530 changed the Health rows of 499, and 531 the texts again.
      // The newest comes off first and goes on last.
      const later = ['499_whatsapp_live_templates', '527_health_page_and_failure_notices', '530_calmer_jobs_and_retention', '531_whatsapp_template_final_wording']
        .map((n) => read(`20261211000${n}`));
      const state = async () => (await admin.query("select md5(string_agg(name || body || buttons::text || audience, ',' order by name)) as h from public.whatsapp_templates")).rows[0].h;
      const after = await state();
      for (const one of [...later].reverse()) await admin.query(one('rollbacks', '.down.sql'));
      await admin.query(sql('rollbacks', '.down.sql'));
      assert.equal((await admin.query('select 1 from public.whatsapp_templates where name = any($1)', [REMOVED])).rowCount, 10);
      assert.equal((await admin.query("select 1 from public.notification_templates where channels ? 'whatsapp'")).rowCount, 2);
      await admin.query(sql('migrations', '.sql'));
      for (const one of later) await admin.query(one('migrations', '.sql'));
      assert.equal(await state(), after);
    },
  },
];
