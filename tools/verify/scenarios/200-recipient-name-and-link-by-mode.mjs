/**
 * Scenario 200: a vendor is greeted by the public business name (or by no name) and linked to vendor pages; a buyer is never sent
 * to a vendor page. One account holds both modes: its profile (buyer-mode) name differs from its vendor business name.
 * Every message goes through its real writer: booking_wa_claim + the real drainBookingWhatsApp, vendor_wa_alert_claim + the real
 * drainVendorAlerts, and notify(). All names, ids and numbers are made up.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { FEE, addQuote, choose, makeWorld } from '../p13x-fixtures.mjs';
import { createVendor } from '../helpers.mjs';

export const title = 'Recipient name and link by mode: vendor gets business name or none and vendor links; buyer never gets vendor links';

const repo = join(import.meta.dirname, '..', '..', '..');
const BUYER_MODE_NAME = 'Qwerty Fakebuyerprofile';
const loadModule = async (file) => {
  globalThis.Deno = { env: { get: (k) => process.env[k] } };
  return import(pathToFileURL(join(repo, 'supabase/functions/process-jobs', file)).href);
};

/** The part of supabase-js the two drains use. */
function client(admin, as) {
  return {
    async rpc(fn, args = {}) {
      const keys = Object.keys(args);
      const values = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
      try {
        const res = await as({ role: 'service_role' }, (c) => c.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, values));
        let data = res.rows[0].r;
        // Quiet hours must not make the test depend on the hour it runs.
        if (fn === 'global_switches_get' && data) data = { ...data, quiet_hours_whatsapp: false };
        // The vendor copy is switched on: without it a vendor has no template to look at.
        if (fn === 'wa_vendor_template_flags') data = { askalert_inspection_reminder_vendor: true };
        return { data, error: null };
      } catch (e) {
        return { data: null, error: { message: e.message } };
      }
    },
    from(table) {
      assert.equal(table, 'whatsapp_outbox');
      return {
        async upsert(row) {
          try {
            await admin.query(
              `insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3::jsonb, $4)
               on conflict (idempotency_key) do nothing`,
              [row.identity_id, row.idempotency_key, JSON.stringify(row.payload), row.status]);
            return { error: null };
          } catch (e) {
            return { error: { message: e.message } };
          }
        },
      };
    },
  };
}

async function link(admin, userId) {
  const id = randomUUID();
  await admin.query(
    `insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at)
     values ($1, $2, $3, $4, now(), now())`,
    [id, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`, `p200-${id}`, userId]);
  return id;
}

async function bookingWorld(ctx, businessName) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const chosen = await choose(ctx, w, q);
  await ctx.admin.query('update public.profiles set display_name = $2 where id = $1', [w.buyer, BUYER_MODE_NAME]);
  // The same account's buyer-mode profile name, next to its vendor business name.
  await ctx.admin.query('update public.profiles set display_name = $2 where id = $1', [q.vendor.userId, BUYER_MODE_NAME]);
  await ctx.admin.query('update public.vendor_profiles set business_name = $2 where user_id = $1', [q.vendor.userId, businessName]);
  const buyerIdentity = await link(ctx.admin, w.buyer);
  const vendorIdentity = await link(ctx.admin, q.vendor.userId);
  await ctx.admin.query("update public.booking_wa_queue set status = 'done'");
  return { w, vendor: q.vendor, bookingId: chosen.bookingId, buyerIdentity, vendorIdentity };
}

async function sendBooking(ctx, x, eventKey) {
  process.env.BOOKING_BUTTON_SECRET = 'verify-secret-not-real';
  const { drainBookingWhatsApp } = await loadModule('booking-deliveries.ts');
  await ctx.admin.query("update public.booking_wa_queue set status = 'done'");
  await ctx.admin.query(`select public.booking_write_event($1, $2, 'system', null, '{}'::jsonb, $3)`, [x.bookingId, eventKey, `p200:${eventKey}:${randomUUID()}`]);
  const logs = [];
  await drainBookingWhatsApp(client(ctx.admin, ctx.as), (f) => logs.push(f), 'https://example.test');
  assert.deepEqual(logs, [], 'no log lines');
  const rows = (await ctx.admin.query(
    'select identity_id, payload from public.whatsapp_outbox where identity_id = any($1::uuid[]) and idempotency_key like $2',
    [[x.buyerIdentity, x.vendorIdentity], 'booking:%'])).rows;
  return { vendor: rows.find((r) => r.identity_id === x.vendorIdentity)?.payload, buyer: rows.find((r) => r.identity_id === x.buyerIdentity)?.payload };
}

const greeting = (payload) => payload?.templateValues?.name;

export const tests = [
  {
    name: 'a booking message to a vendor greets the business name, never the buyer-mode profile name; the buyer is greeted by their own',
    async run(ctx) {
      const x = await bookingWorld(ctx, 'Fakecool Services');
      const sent = await sendBooking(ctx, x, 'visit_rescheduled');
      assert.ok(sent.vendor, 'the vendor message exists');
      assert.equal(greeting(sent.vendor), 'Fakecool Services');
      assert.doesNotMatch(JSON.stringify(sent.vendor), /Qwerty|Fakebuyerprofile/);
      assert.equal(greeting(sent.buyer), 'Qwerty', 'the buyer is greeted by their own first name');
    },
  },
  {
    name: 'an empty business name gives a greeting with no name',
    async run(ctx) {
      const x = await bookingWorld(ctx, '   ');
      const sent = await sendBooking(ctx, x, 'visit_rescheduled');
      assert.equal(greeting(sent.vendor), 'there');
      assert.doesNotMatch(JSON.stringify(sent.vendor), /Qwerty|Fakebuyerprofile/);
    },
  },
  {
    name: 'an unusable business name (a long number, @, a link or braces) gives a greeting with no name; a long one is cut to 40',
    async run(ctx) {
      for (const bad of ['Call 08012345678', 'mail@fake.test', 'see https://x.test', 'Fake {name}']) {
        const x = await bookingWorld(ctx, bad);
        const sent = await sendBooking(ctx, x, 'visit_rescheduled');
        assert.equal(greeting(sent.vendor), 'there', bad);
      }
      const x = await bookingWorld(ctx, 'F'.repeat(80));
      const sent = await sendBooking(ctx, x, 'visit_rescheduled');
      assert.ok(greeting(sent.vendor).length <= 40);
    },
  },
  {
    name: 'the vendor link in a booking message is the vendor booking page from the shared builder, and the buyer message has no vendor link',
    async run(ctx) {
      const x = await bookingWorld(ctx, 'Fakecool Services');
      const sent = await sendBooking(ctx, x, 'visit_photo_requested');
      const body = JSON.stringify(sent.vendor ?? {});
      assert.ok(body.includes(`/vendor/bookings/detail/?id=${x.bookingId}`), body.slice(0, 300));
      assert.doesNotMatch(body, /\/app\//);
      assert.doesNotMatch(JSON.stringify(sent.buyer ?? {}), /\/vendor\//);
    },
  },
  {
    name: 'a payout-account alert to a vendor greets the business name or no name, never the buyer-mode profile name',
    async run(ctx) {
      const { drainVendorAlerts } = await loadModule('vendor-alert-deliveries.ts');
      for (const [business, expected] of [['Fakecool Services', 'Fakecool Services'], [null, 'there'], ['Call 08012345678', 'there']]) {
        const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
        await ctx.admin.query('update public.profiles set display_name = $2 where id = $1', [v.userId, BUYER_MODE_NAME]);
        await ctx.admin.query('update public.vendor_profiles set business_name = $2 where user_id = $1', [v.userId, business]);
        const identity = await link(ctx.admin, v.userId);
        const alert = (await ctx.admin.query(
          `insert into public.vendor_wa_alerts (user_id, kind, ref_id, params) values ($1, 'bank_changed', gen_random_uuid(), '{"last4":"4821","until":"tomorrow"}'::jsonb) returning id`,
          [v.userId])).rows[0].id;
        const claimed = (await ctx.admin.query('select public.vendor_wa_alert_claim(50, 60) as c')).rows[0].c.find((c) => c.alert_id === alert);
        assert.equal(claimed.first_name, null, 'the buyer-mode name never leaves the database for a vendor');
        await ctx.admin.query(`update public.vendor_wa_alerts set status = 'queued', lease_expires_at = null where id = $1`, [alert]);
        await drainVendorAlerts(client(ctx.admin, ctx.as), () => {});
        const row = (await ctx.admin.query('select payload from public.whatsapp_outbox where identity_id = $1', [identity])).rows[0];
        assert.ok(row, 'the alert was queued');
        assert.equal(row.payload.templateValues.name, expected);
        assert.doesNotMatch(JSON.stringify(row.payload), /Qwerty|Fakebuyerprofile/);
      }
    },
  },
  {
    name: 'in-app notices through notify(): every vendor-mode event links to a vendor page, every buyer-mode event to a buyer page, and none holds a person name',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const chosen = await choose(ctx, w, q);
      await ctx.admin.query('update public.profiles set display_name = $2 where id in ($1, $3)', [w.buyer, BUYER_MODE_NAME, q.vendor.userId]);
      const vendorKeys = [
        'booking.paid', 'booking_change_paid', 'booking_change_in_review', 'booking_job_confirmed_done', 'payout.scheduled', 'payout.processing',
        'payout.paid', 'payout.failed', 'payout.held', 'booking_disputed', 'booking_dispute_resolved', 'vendor_bank_review', 'vendor_bank_approved',
        'vendor_bank_changed', 'visit_under_review', 'lead_reopened', 'quote_reopened', 'vendor_bank_not_me', 'job_price_more_time_vendor',
        'job_price_reminder_vendor', 'review_received',
      ];
      const buyerKeys = [
        'payment.receipt', 'booking_job_price_ready', 'booking_vendor_marked_done', 'inspection_fee_reminder', 'booking_cancelled',
        'booking_skip_price_ready', 'booking_job_auto_confirmed', 'job_price_more_time_buyer', 'payout.held.buyer', 'booking_disputed',
        'booking_dispute_resolved', 'visit_under_review',
      ];
      const run = async (userId, mode, key) => {
        const exists = (await ctx.admin.query('select 1 from public.notification_templates where event_key = $1', [key])).rowCount;
        if (!exists) return null;
        const id = (await ctx.admin.query(
          `select public.notify($1, $2, $3, '{}'::jsonb, null, $4, $5, null) as id`, [userId, mode, key, `p200:${mode}:${key}:${randomUUID()}`, chosen.bookingId])).rows[0].id;
        return (await ctx.admin.query('select title, body, url from public.notifications where id = $1', [id])).rows[0];
      };
      const bad = [];
      let checked = 0;
      for (const key of vendorKeys) {
        const n = await run(q.vendor.userId, 'vendor', key);
        if (!n) continue;
        checked += 1;
        if (!n.url || !n.url.startsWith('/vendor/')) bad.push(`vendor ${key} -> ${n.url}`);
        if (/Qwerty|Fakebuyerprofile/.test(`${n.title} ${n.body}`)) bad.push(`vendor ${key} text`);
      }
      for (const key of buyerKeys) {
        const n = await run(w.buyer, 'buyer', key);
        if (!n) continue;
        checked += 1;
        if (!n.url || !n.url.startsWith('/app/')) bad.push(`buyer ${key} -> ${n.url}`);
        if (/Qwerty|Fakebuyerprofile/.test(`${n.title} ${n.body}`)) bad.push(`buyer ${key} text`);
      }
      assert.ok(checked >= 20, `checked ${checked}`);
      assert.deepEqual(bad, [], bad.join('; '));
    },
  },
];
