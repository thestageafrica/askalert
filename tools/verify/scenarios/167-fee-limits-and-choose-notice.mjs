import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor } from '../helpers.mjs';
import { addQuote, call, makeWorld, seedLead } from '../p13x-fixtures.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';
import { drainClient, loadDrain } from './158-buyer-delivery-drain.mjs';

export const title = 'One source for inspection fee limits (web and WhatsApp, area tier); Choose sends its confirmation once; payment_due links are the served shape';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (name) => readFileSync(join(repo, 'supabase', 'migrations', name), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const one = async (admin, sql, params) => (await admin.query(sql, params)).rows[0];
const SITE = 'https://site.test';
const VISIT = new Date(Date.now() + 2 * 24 * 3600 * 1000);
VISIT.setUTCHours(9, 0, 0, 0);

// ---- fee limits ------------------------------------------------------------------------------------------------------
async function feeWorld(ctx, { tier }) {
  const w = await makeWorld(ctx, { min: 500000, max: 1000000 });
  if (tier) {
    await call(ctx.as, w.ops, "select public.admin_set_fee_tier('lagos:lekki', 'premium')");
    await call(ctx.as, await createAdmin(ctx.admin, 'admin_super'), "select public.admin_set_fee_limit($1, $2, 'premium', 900000, 2000000, 'test limit')", [w.cat, w.svc]);
  }
  const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
  const leadId = await seedLead(ctx.admin, w.created, vendor.profileId);
  const options = async () => (await svc(ctx.as, 'select public.booking_wa_quote_options($1, $2) as r', [vendor.userId, leadId])).rows[0].r;
  const waSend = async (amount) =>
    (await svc(ctx.as, 'select public.booking_wa_send_quote($1, $2, $3, $4, $5::jsonb, $6) as r',
      [vendor.userId, leadId, 'inspection', amount, '{}', `t167:${randomUUID()}`])).rows[0].r;
  return { w, options, waSend };
}
const clearTier = async (ctx, w) => call(ctx.as, w.ops, "select public.admin_set_fee_tier('lagos:lekki', '')");

// ---- Choose ----------------------------------------------------------------------------------------------------------
async function setup(admin, as, { optedOut = false, muted = false } = {}) {
  await admin.query(read('20261211000109_fee_limits_one_source_and_choose_notice.sql')); // scenario 165 puts 107's accept function back
  await admin.query(read('20261211000111_stale_choose_guard.sql')); // and its three-argument Choose function
  const w = await world(admin, as);
  await admin.query("update public.requests set status = 'active', need_payload = coalesce(need_payload, '{}'::jsonb) || '{\"title\":\"Generator repair\"}'::jsonb where id = $1", [w.requestId]);
  await admin.query('update public.vendor_leads set mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1) where id = $2', [w.requestId, w.leadId]);
  await admin.query('delete from public.buyer_update_deliveries');
  const identityId = randomUUID();
  const phone = `+2347${Math.floor(10000000 + Math.random() * 89999999)}`;
  await admin.query(
    'insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at, opted_out_at) values ($1, $2, $3, $4, now(), now(), $5)',
    [identityId, phone, `p167-${identityId}`, w.buyer, optedOut ? new Date().toISOString() : null]);
  await admin.query('update public.profiles set phone_e164 = $2 where id = $1', [w.buyer, phone]);
  await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":0,"endHour":0}'::jsonb)
                     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [w.buyer]);
  if (muted) await admin.query("update public.requests set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb) || '{\"muted\":true}'::jsonb where id = $1", [w.requestId]);
  return { ...w, buyerIdentityId: identityId };
}
const sendQuote = async (as, w, kind, amount, breakdown = {}) =>
  svc(as, "select public.vendor_send_quote_internal($1, $2, $3, $4::jsonb, '', null, 48, 'system', null) as r", [w.leadId, kind, amount, JSON.stringify(breakdown)]);
const choose = (as, w) => svc(as, 'select public.service_buyer_accept_quote_choice($1, 1, $2) as r', [w.requestId, w.buyer]).then((r) => r.rows[0].r);
const book = async (as, w) => {
  const quoteId = (await svc(as, 'select id from public.quotes where request_id = $1 order by created_at desc limit 1', [w.requestId])).rows[0].id;
  return call(as, w.buyer, 'select public.buyer_accept_quote($1) as r', [quoteId]).then((r) => r.rows[0].r);
};
const deliveries = async (admin, w, milestone = 'payment_due') =>
  Object.fromEntries((await admin.query('select channel, status, reason, body, payload from public.buyer_update_deliveries where request_id = $1 and milestone = $2', [w.requestId, milestone])).rows.map((r) => [r.channel, r]));
const outbox = async (admin, w) =>
  (await admin.query("select payload->>'body' as body from public.whatsapp_outbox where identity_id = $1 and payload->>'notificationEvent' = 'payment_due'", [w.buyerIdentityId])).rows;

const cleanupWorld = async (admin) => {
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query("delete from public.catalog_versions where change_note in ('p144 moderator', 'p13x')");
  await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%' or category_slug like 'p13x-%'");
  await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%' or category_slug like 'p13x-%'");
};
const cleaned = (tests) => tests.map((t) => ({ ...t, run: async (ctx) => { try { return await t.run(ctx); } finally { await cleanupWorld(ctx.admin); } } }));

const allTests = [
  {
    name: 'a fee inside the area-tier limit is accepted on the web and on WhatsApp, and the WhatsApp options show that range',
    async run(ctx) {
      const f = await feeWorld(ctx, { tier: true });
      const opts = await f.options();
      assert.equal(opts.status, 'ok', JSON.stringify(opts));
      assert.deepEqual([opts.fee_min_minor, opts.fee_max_minor], [900000, 2000000], 'the prompt shows the tier range, not the service range');
      assert.ok(opts.fee_default_minor >= 900000 && opts.fee_default_minor <= 2000000);
      await addQuote(ctx, f.w, { type: 'inspection', amount: 1500000 }); // web: above the service's 10,000, inside the tier
      const sent = await f.waSend(1500000);
      assert.equal(sent.status, 'ok', JSON.stringify(sent));
      await clearTier(ctx, f.w);
    },
  },
  {
    name: 'a fee above the area-tier limit is refused on both channels with the same range',
    async run(ctx) {
      const f = await feeWorld(ctx, { tier: true });
      await assert.rejects(addQuote(ctx, f.w, { type: 'inspection', amount: 2100000 }), /inspection_fee_out_of_range: allowed ₦9,000 to ₦20,000/);
      const refused = await f.waSend(2100000);
      assert.deepEqual([refused.status, refused.code, refused.min_minor, refused.max_minor], ['error', 'fee_out_of_range', 900000, 2000000]);
      const fmt = async (n) => (await one(ctx.admin, 'select public.format_naira_minor($1) as t', [n])).t;
      assert.equal(await fmt(refused.min_minor), '₦9,000');
      assert.equal(await fmt(refused.max_minor), '₦20,000');
      // and below it, too
      assert.equal((await f.waSend(100000)).code, 'fee_out_of_range');
      await clearTier(ctx, f.w);
    },
  },
  {
    name: 'a ₦15,000 inspection offer on a lead limited to ₦5,000 to ₦10,000 is refused on WhatsApp and on the web with the same message; ₦7,000 is accepted',
    async run(ctx) {
      const f = await feeWorld(ctx, { tier: false });
      const opts = await f.options();
      assert.deepEqual([opts.fee_min_minor, opts.fee_max_minor], [500000, 1000000]);
      // Web: the server error carries the range; the app turns it into the sentence below (vendor-quotes-remote.ts).
      const webError = await addQuote(ctx, f.w, { type: 'inspection', amount: 1500000 }).then(() => null, (e) => e.message);
      const range = /inspection_fee_out_of_range: allowed (.+) to (.+)$/m.exec(webError ?? '');
      assert.ok(range, `web refused: ${webError}`);
      const webMessage = `The inspection fee must be between ${range[1]} and ${range[2]}.`;
      // WhatsApp: the same limits come back as numbers; the bot words them with the same sentence (booking-inbound.ts feeRangeMessage).
      const refused = await f.waSend(1500000);
      assert.deepEqual([refused.status, refused.code], ['error', 'fee_out_of_range']);
      const fmt = async (n) => (await one(ctx.admin, 'select public.format_naira_minor($1) as t', [n])).t;
      const waMessage = `The inspection fee must be between ${await fmt(refused.min_minor)} and ${await fmt(refused.max_minor)}.`;
      assert.equal(waMessage, webMessage);
      assert.equal(webMessage, 'The inspection fee must be between ₦5,000 and ₦10,000.');
      assert.equal((await f.waSend(700000)).status, 'ok');
      const lim = (await svc(ctx.as, 'select public.inspection_fee_limits($1, null) as r', [f.w.created.request_id ?? f.w.created.id])).rows[0].r;
      assert.deepEqual([lim.fee_min_minor, lim.fee_max_minor], [500000, 1000000]);
      const src = (await one(ctx.admin, "select pg_get_functiondef('public.quotes_validate_type()'::regprocedure) as d")).d
        + (await one(ctx.admin, "select pg_get_functiondef('public.booking_wa_quote_options(uuid, uuid)'::regprocedure) as d")).d;
      assert.equal((src.match(/inspection_fee_limits/g) ?? []).length, 2, 'the trigger and the WhatsApp options call the one function');
    },
  },
  {
    name: 'Choose on WhatsApp: the confirmation comes back at once, the drain skips its WhatsApp copy, the other channels stay queued and go out once',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const w = await setup(admin, as);
      await sendQuote(as, w, 'custom', 14500000);
      const r = await choose(as, w);
      assert.equal(r.notice, 'You chose ' + (await one(admin, "select left(coalesce(nullif(btrim(business_name), ''), nullif(btrim(display_name), ''), 'your vendor'), 60) as n from public.vendor_profiles where id = $1", [w.vendor.profileId])).n + ' for Generator repair. Pay ₦145,000 in the app to confirm your booking.');
      const before = await deliveries(admin, w);
      assert.deepEqual([before.whatsapp.status, before.whatsapp.reason], ['skipped', 'sent_on_choose']);
      assert.equal(before.push.status, 'queued');
      assert.equal(before.email.status, 'queued');
      assert.equal(before.in_app.status, 'sent');
      const logs = [];
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), (f) => logs.push(f));
      assert.deepEqual(await outbox(admin, w), [], 'the drain sent no WhatsApp copy');
      const after = await deliveries(admin, w);
      assert.equal(after.whatsapp.reason, 'sent_on_choose');
      assert.notEqual(after.push.status, 'queued', 'push and email were still handed to the drain');
      assert.notEqual(after.email.status, 'queued');
      assert.equal((await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {})).claimed, 0);
    },
  },
  {
    name: 'an inspection offer chosen on WhatsApp returns the visit and the credit line; choosing twice returns no second notice',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      await sendQuote(as, w, 'inspection_offer', 500000, { visitAt: VISIT.toISOString() });
      const r = await choose(as, w);
      assert.match(r.notice, /^You chose .+ for Generator repair\. Visit: .+ (AM|PM)\. Pay the ₦5,000 inspection fee to confirm the visit\. It is credited to the job if you hire this vendor\.$/);
      const again = await choose(as, w).catch((e) => ({ error: e.message }));
      assert.equal(again.notice ?? null, null, 'a repeated tap gives no second notice');
    },
  },
  {
    name: 'a muted request gives no WhatsApp notice and no skip mark; the in-app notice is still recorded',
    async run({ admin, as }) {
      const w = await setup(admin, as, { muted: true });
      await sendQuote(as, w, 'custom', 4500000);
      const r = await choose(as, w);
      assert.equal(r.notice ?? null, null);
      const d = await deliveries(admin, w);
      assert.equal(d.in_app.status, 'sent');
      assert.equal(d.whatsapp.status, 'muted');
      assert.notEqual(d.whatsapp.reason, 'sent_on_choose');
    },
  },
  {
    name: 'an opted-out buyer gets no WhatsApp notice from Choose; the drain skips it as opted out and push and email stay queued',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const w = await setup(admin, as, { optedOut: true });
      await sendQuote(as, w, 'custom', 4500000);
      const r = await choose(as, w);
      assert.equal(r.notice ?? null, null);
      const d = await deliveries(admin, w);
      assert.equal(d.whatsapp.status, 'queued');
      assert.equal(d.push.status, 'queued');
      assert.equal(d.email.status, 'queued');
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      assert.equal((await deliveries(admin, w)).whatsapp.reason, 'opted_out');
      assert.deepEqual(await outbox(admin, w), []);
    },
  },
  {
    name: 'payment_due link: WhatsApp (drain), email (real drain, provider call captured) and push all use /app/request/open/?id=, including a notice stored in the old shape',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const w = await setup(admin, as);
      await sendQuote(as, w, 'custom', 4500000);
      await book(as, w); // the app Book button: WhatsApp copy is left to the drain
      const open = `/app/request/open/?id=${w.requestId}`;
      const before = await deliveries(admin, w);
      assert.equal(before.whatsapp.status, 'queued', 'the app Book button leaves the WhatsApp copy to the drain');
      // The delivery rows are written with the old shape in their payload (a notice made before the link builder existed).
      assert.equal(before.email.payload.url, `/app/request/${w.requestId}`, 'old shape stored on the notice');

      const saved = { ...process.env };
      const realFetch = globalThis.fetch;
      const mails = [];
      try {
        Object.assign(process.env, { RESEND_API_KEY: 're_test', EMAIL_NOTIFICATIONS_FROM: 'AskAlert <notify@askalert.test>', SUPPORT_EMAIL: 'support@askalert.test',
          EMAIL_SITE_URL: SITE, WHATSAPP_REPLY_MODE: 'live', WHATSAPP_LIVE_ENABLED: 'true' });
        globalThis.fetch = async (url, init) => {
          if (String(url).includes('resend')) {
            mails.push(String(init?.body ?? ''));
            return new Response(JSON.stringify({ id: 'mail_1' }), { status: 200, headers: { 'content-type': 'application/json' } });
          }
          return realFetch(url, init);
        };
        await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      } finally {
        globalThis.fetch = realFetch;
        for (const k of ['RESEND_API_KEY', 'EMAIL_NOTIFICATIONS_FROM', 'SUPPORT_EMAIL', 'EMAIL_SITE_URL', 'WHATSAPP_REPLY_MODE', 'WHATSAPP_LIVE_ENABLED']) {
          if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
        }
      }
      const wa = await outbox(admin, w);
      assert.equal(wa.length, 1, 'one WhatsApp copy, from the drain');
      assert.ok(wa[0].body.includes(`${SITE}${open}`) || wa[0].body.includes(open), `WhatsApp link: ${wa[0].body}`);
      assert.ok(!new RegExp(`/app/request/(?!open/)${w.requestId}`).test(wa[0].body), 'no old shape on WhatsApp');
      // The quote itself also queued its own email; the payment notice is the one that asks to pay.
      const payMails = mails.filter((m) => /confirm your booking/.test(m));
      assert.equal(payMails.length, 1, 'one payment email');
      const sentMail = JSON.parse(payMails[0]);
      const mail = `${sentMail.html}\n${sentMail.text}`.replace(/&amp;/g, '&');
      // The email layout pins the host to the public site, so the path is what is checked.
      assert.ok(mail.includes(`https://www.askalert.com${open}`), 'email button is the open shape');
      assert.ok(!new RegExp(`/app/request/(?!open/)${w.requestId}`).test(mail), 'no old shape in the email');

      // Push reads the stored notification: new notices are repaired as they are stored; send-push repairs one already stored.
      const stored = (await one(admin, "select url from public.notifications where user_id = $1 and data->>'milestone' = 'payment_due'", [String(w.buyer)])).url;
      assert.equal(stored, open, 'push notice stored in the served shape');
      await admin.query('set session_replication_role = replica');
      const oldId = (await one(admin, "insert into public.notifications (user_id, event_type, title, body, url, mode) values ($1, 'reminder', 'Old', 'Old notice', $2, 'buyer') returning id", [String(w.buyer), `/app/request/${w.requestId}`])).id;
      await admin.query('set session_replication_role = origin');
      assert.equal((await one(admin, 'select url from public.notifications where id = $1', [oldId])).url, `/app/request/${w.requestId}`, 'an old notice exists');
      const links = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/auth-email/web-links.ts')).href);
      assert.equal(links.safeWebPath(`/app/request/${w.requestId}`, '/app/'), open, 'the repair send-push applies');
      const pushSrc = readFileSync(join(repo, 'supabase/functions/send-push/index.ts'), 'utf8');
      assert.match(pushSrc, /url:\s*safeWebPath\(notification\.url/, 'send-push repairs the stored link when sending');
    },
  },
];

export const tests = [
  ...allTests.slice(0, 3),
  ...cleaned(allTests.slice(3)),
  {
    name: 'cleanup: the catalogs published for these tests are removed',
    async run({ admin }) { await cleanupWorld(admin); },
  },
];
