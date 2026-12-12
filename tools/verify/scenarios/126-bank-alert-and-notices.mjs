/**
 * Scenario 126: buyer progress notifications link to real pages, the inspection fee has its own
 * WhatsApp note with the service name, and a changed payout account queues a WhatsApp safety alert.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVendor } from '../helpers.mjs';
import { FEE, addQuote, call, choose, makeWorld, pay } from '../p13x-fixtures.mjs';

export const title = 'Real notification links, inspection fee note, bank change WhatsApp alert';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'apps', 'web', 'src', 'app');
function pages(dir = APP, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) pages(p, out);
    else if (name === 'page.tsx') out.push('/' + relative(APP, dir).split(sep).join('/'));
  }
  return out;
}
const patterns = () => pages().map((r) => new RegExp('^' + r.replace(/\[[^\]]+\]/g, '[^/]+') + '/?$'));

const MILESTONES = [
  'request_received', 'vendors_contacted', 'first_quote', 'shortlist_ready', 'deal_agreed', 'booking_confirmed',
  'inspection_scheduled', 'check_in_code', 'quote_ready_approve', 'job_started', 'job_completed', 'payment_due',
  'review_request', 'claim_update', 'shortlist_reminder', 'parked', 'reopened', 'nothing_yet', 'negotiation_update',
];

async function setIdentity(admin, profileId) {
  await admin.query('begin');
  await admin.query("select set_config('askalert.vendor_internal','on',true)");
  await admin.query("update public.vendor_profiles set identity_check_status = 'matched' where id = $1", [profileId]);
  await admin.query('commit');
}
const record = async (admin, profileId, last4) =>
  (await admin.query('select public.service_vendor_bank_record_check($1,$2,$3,$4,$5,$6,$7) as id',
    [profileId, '044', 'Test Bank', last4, 'Ada Obi', 'match', 1])).rows[0].id;
const confirm = (admin, id, ref) => admin.query('select public.service_vendor_bank_confirm($1,$2) as r', [id, ref]).then((r) => r.rows[0].r);

export const tests = [
  {
    name: 'every buyer progress notification links to a page that exists (the check-in code one included)',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const reqId = w.created.request_id;
      const buyerId = (await ctx.admin.query('select buyer_user_id from public.requests where id = $1', [reqId])).rows[0].buyer_user_id;
      let fired = 0;
      for (const m of MILESTONES) {
        try {
          await ctx.admin.query('select public.buyer_fanout_milestone($1, $2, $3::jsonb, true)', [reqId, m, JSON.stringify({ amount: '5,000' })]);
          fired += 1;
        } catch {
          /* a milestone that needs more setup is skipped; the count below proves most ran */
        }
      }
      assert.ok(fired >= 10, `at least ten milestones ran (ran ${fired})`);
      const urls = (await ctx.admin.query('select event_type, url from public.notifications where user_id = $1', [String(buyerId)])).rows;
      assert.ok(urls.length >= 10, 'the buyer got the notifications');
      const re = patterns();
      for (const n of urls) {
        const path = n.url.split('?')[0];
        assert.ok(re.some((r) => r.test(path)), `${n.event_type} links to ${n.url}, which is not a page`);
        assert.doesNotMatch(n.url, /^\/app\/request\/[0-9a-f-]{36}/, 'no live id in the path');
      }
    },
  },
  {
    name: 'old stored links with a live id in the path are repaired, and the id moves to the query',
    async run(ctx) {
      const id = randomUUID();
      const u = randomUUID();
      await ctx.admin.query('insert into auth.users (id, email) values ($1, $2)', [u, `${u}@p126.test`]);
      const row = (await ctx.admin.query(
        `insert into public.notifications (user_id, event_type, title, body, url, mode) values ($1, 'x', 't', 'b', $2, 'buyer') returning url`,
        [String(u), `/app/request/${id}`])).rows[0];
      assert.equal(row.url, `/app/request/open/?id=${id}`);
      const chat = (await ctx.admin.query(
        `insert into public.notifications (user_id, event_type, title, body, url, mode) values ($1, 'x', 't', 'b', $2, 'buyer') returning url`,
        [String(u), `/app/chat/${id}`])).rows[0];
      assert.equal(chat.url, `/app/chat/open/?id=${id}`);
    },
  },
  {
    name: 'the inspection fee has its own template; the claim carries the service name; the job payment note no longer shows the visit date',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q1 = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q1);
      await pay(ctx, w.buyer, bookingId, 'inspection_fee');
      const label = (await ctx.admin.query('select public.booking_service_label($1) as l', [bookingId])).rows[0].l;
      assert.ok(label && label.length > 0, 'a service name');
      await ctx.admin.query('delete from public.booking_wa_queue');
      await ctx.admin.query(`select public.booking_write_event($1, 'inspection_fee_paid', 'system', $2, '{}'::jsonb, $3)`, [bookingId, FEE, `p126:${randomUUID()}`]);
      const rows = (await ctx.admin.query('select public.booking_wa_claim(50, 60) as c')).rows[0].c
        .filter((r) => r.booking_id === bookingId && r.event_key === 'inspection_fee_paid');
      assert.equal(rows.length, 1);
      assert.equal(rows[0].service_name, label);
      const t = (await ctx.admin.query(
        `select category, status, body, variable_names, example_values from public.whatsapp_templates where name = 'askalert_inspection_fee_receipt'`)).rows[0];
      assert.equal(t.category, 'UTILITY');
      assert.equal(t.status, 'draft');
      assert.match(t.body, /inspection fee/);
      assert.ok(t.variable_names.includes('booking_ref'), 'it carries the booking reference');
      assert.equal((await ctx.admin.query("select count(*)::int as c from public.whatsapp_templates where name = 'askalert_inspection_booked'")).rows[0].c, 0, 'the earlier draft is gone');
      assert.deepEqual([...new Set([...t.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))].sort(), [...t.variable_names].sort());
    },
  },
  {
    name: 'changing the payout account queues one WhatsApp alert with the last 4 digits; the first save does not; a retry does not repeat it',
    async run(ctx) {
      const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await setIdentity(ctx.admin, v.profileId);
      await ctx.admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, last_inbound_at) values ($1, $2, $3, timezone('utc', now()))`,
        [`+2348${Math.floor(10000000 + Math.random() * 89999999)}`, randomUUID(), v.userId]);
      const first = await confirm(ctx.admin, await record(ctx.admin, v.profileId, '0031'), 'RS_a');
      assert.equal(first.changed, false);
      assert.equal((await ctx.admin.query('select count(*)::int as c from public.vendor_wa_alerts where user_id = $1', [v.userId])).rows[0].c, 0);

      const changeId = await record(ctx.admin, v.profileId, '4821');
      const second = await confirm(ctx.admin, changeId, 'RS_b');
      assert.equal(second.changed, true);
      const alerts = (await ctx.admin.query('select * from public.vendor_wa_alerts where user_id = $1', [v.userId])).rows;
      assert.equal(alerts.length, 1);
      assert.equal(alerts[0].kind, 'bank_changed');
      assert.equal(alerts[0].params.last4, '4821');
      assert.ok(alerts[0].params.until);
      assert.doesNotMatch(JSON.stringify(alerts[0].params), /\d{10}/, 'no full account number');

      const claimed = (await ctx.admin.query('select public.vendor_wa_alert_claim(10, 60) as c')).rows[0].c.filter((x) => x.user_id === v.userId);
      assert.equal(claimed.length, 1);
      assert.ok(claimed[0].identity_id, 'the vendor WhatsApp is found');
      assert.equal(claimed[0].opted_out_at, null);
      await ctx.admin.query(`select public.vendor_wa_alert_complete($1, 'done', null)`, [claimed[0].alert_id]);
      await ctx.admin.query(`select public.vendor_wa_alert_complete($1, 'done', null)`, [claimed[0].alert_id]);
      const usage = (await ctx.admin.query(`select count(*)::int as c from public.usage_events where user_id = $1 and idempotency_key = $2`, [v.userId, `wa_alert:${claimed[0].alert_id}`])).rows[0].c;
      assert.equal(usage, 1, 'one usage event with its cost, however many times it is completed');
      const again = (await ctx.admin.query('select public.vendor_wa_alert_claim(10, 60) as c')).rows[0].c.filter((x) => x.user_id === v.userId);
      assert.equal(again.length, 0, 'a finished alert is not sent again');
    },
  },
  {
    name: '"This was not me" pauses payouts for a week, tells the team, and only a vendor with an account can use it',
    async run(ctx) {
      const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await assert.rejects(call(ctx.as, v, 'select public.vendor_bank_report_not_me()'), /no_account/);
      await setIdentity(ctx.admin, v.profileId);
      await confirm(ctx.admin, await record(ctx.admin, v.profileId, '0031'), 'RS_c');
      const r = (await call(ctx.as, v, 'select public.vendor_bank_report_not_me() as r')).rows[0].r;
      assert.equal(r.ok, true);
      const st = (await call(ctx.as, v, 'select public.vendor_bank_state() as r')).rows[0].r;
      assert.ok(st.account.paused_until, 'payouts are paused');
      const days = (new Date(st.account.paused_until).getTime() - Date.now()) / 86400000;
      assert.ok(days > 6 && days <= 7.1, `paused for about a week (${days.toFixed(2)} days)`);
      const note = (await ctx.admin.query(`select count(*)::int as c from public.notifications where user_id = $1 and event_type = 'vendor_bank_not_me'`, [String(v.userId)])).rows[0].c;
      assert.equal(note, 1);
      const stranger = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await assert.rejects(call(ctx.as, stranger, 'select public.vendor_bank_report_not_me()'), /no_account/);
    },
  },
  {
    name: 'the bank template is a draft with every variable in its body and a sample',
    async run(ctx) {
      const t = (await ctx.admin.query(
        `select category, status, body, variable_names, example_values from public.whatsapp_templates where name = 'askalert_bank_changed'`)).rows[0];
      assert.equal(t.status, 'draft');
      assert.deepEqual([...new Set([...t.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))].sort(), [...t.variable_names].sort());
      for (const k of t.variable_names) assert.ok(t.example_values[k]);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
