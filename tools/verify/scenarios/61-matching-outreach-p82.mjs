import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title =
  'Prompt 82/99: matching and outreach (leads always in-app, WhatsApp gated, outbox, instant quotes)';

const call = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

const doc = (slug, extra = {}) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
  ...extra,
});

const base = (categorySlug, extra = {}) => ({
  categorySlug,
  locationSlug: 'lagos:lekki',
  typeSlug: 't1',
  items: [{ serviceSlug: 's1', quantity: 1 }],
  involvement: 'assist',
  startDate: '2030-01-10',
  summary: 'Fix a leak in Lekki Phase 1',
  ...extra,
});

function createAs(as, { channel = 'app', buyerUserId = null, payload, key = null }) {
  return svc(
    as,
    'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
    [channel, buyerUserId, null, null, JSON.stringify(payload), key],
  ).then((r) => r.rows[0].res);
}

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@p82.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P82 Buyer', $2) on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

const setLive = (admin, on) =>
  admin.query(
    `insert into public.app_settings (key, value)
     values ('requests.leads_live', jsonb_build_object('enabled', $1::boolean))
     on conflict (key) do update set value = excluded.value`,
    [on],
  );

async function linkVendorWhatsApp(admin, vendor, { lastInboundAt = null, phone = null } = {}) {
  const phoneE164 =
    phone ?? `+23470${String(Math.floor(10000000 + Math.random() * 89999999)).slice(0, 8)}`;
  const identity = await admin.query(
    `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, last_inbound_at)
     values ($1, $2, $3, $4) returning id`,
    [phoneE164, `hash-${randomUUID()}`, vendor.userId, lastInboundAt],
  );
  const identityId = identity.rows[0].id;
  await admin.query(
    `insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, alerts_paused)
     values ($1, $2, false)
     on conflict (vendor_profile_id) do update
       set identity_id = excluded.identity_id, alerts_paused = false`,
    [vendor.profileId, identityId],
  );
  return { identityId, phoneE164 };
}

async function seedVendorRate(admin, vendorProfileId, categorySlug, priceMinor = 1500000) {
  // Catalog publish keeps categories in step but does not write the legacy services table.
  // Instant quotes still read vendor_rates via services.slug, so seed that bridge here.
  const category = await admin.query(`select id from public.categories where slug = $1`, [
    categorySlug,
  ]);
  assert.ok(category.rows[0]?.id, 'published category must exist');
  const service = await admin.query(
    `insert into public.services (
       category_id, slug, name, status, pricing_model, dimension, unit_label
     ) values ($1, 's1', 'Service one', 'active', 'flat', 'units', 'unit')
     on conflict (category_id, slug) do update set status = 'active'
     returning id`,
    [category.rows[0].id],
  );
  const vs = await admin.query(
    `insert into public.vendor_services (vendor_profile_id, service_id, status)
     values ($1, $2, 'active')
     on conflict (vendor_profile_id, service_id) do update set status = 'active'
     returning id`,
    [vendorProfileId, service.rows[0].id],
  );
  await admin.query(
    `insert into public.vendor_rates (
       vendor_service_id, dim_min, dim_max, basis, price_minor, currency, sort_order
     ) values ($1, 1, 10, 'total', $2, 'NGN', 0)`,
    [vs.rows[0].id, priceMinor],
  );
  return priceMinor;
}

function readMatchingSource() {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(join(here, '..', '..', '..', 'packages', 'core', 'src', 'request-matching.ts'), 'utf8');
}

export const tests = [
  {
    name: 'geo coverage treats lagos:lekki and lekki as the same area',
    async run({ admin }) {
      assert.equal(
        (await admin.query(`select public.geo_covers_location_slug('lekki', 'lagos:lekki') as ok`)).rows[0].ok,
        true,
      );
      assert.equal(
        (await admin.query(`select public.geo_covers_location_slug('ikeja', 'lagos:lekki') as ok`)).rows[0].ok,
        false,
      );
    },
  },
  {
    name: 'an approved plumber covering Lekki gets a match, a lead and an in-app notification when leads are live',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p82-plumb-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p82 plumber') as r");

      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      await admin.query(
        `update public.vendor_profiles
            set category_slugs = array[$1]::text[],
                area_slugs = array['lekki']::text[],
                instant_quote_opt_in = true
          where id = $2`,
        [slug, vendor.profileId],
      );

      await setLive(admin, true);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug),
      });

      assert.ok(made.request_id);
      const matches = (
        await admin.query(
          `select * from public.request_matches where request_id = $1 order by rank`,
          [made.request_id],
        )
      ).rows;
      assert.ok(matches.length >= 1, 'at least one match');
      assert.equal(matches[0].vendor_profile_id, vendor.profileId);
      assert.equal(matches[0].wave, 1);

      const leads = (
        await admin.query(`select * from public.vendor_leads where request_id = $1`, [made.request_id])
      ).rows;
      assert.equal(leads.length, 1);
      assert.equal(leads[0].vendor_profile_id, vendor.profileId);
      assert.ok(['sent', 'pending_send', 'viewed'].includes(leads[0].status));
      assert.equal(leads[0].payload?.phone ?? null, null);
      assert.equal(leads[0].payload?.email ?? null, null);

      const notes = (
        await admin.query(
          `select * from public.notifications
            where user_id = $1 and event_type = 'vendor_lead'
            order by created_at desc limit 1`,
          [vendor.userId],
        )
      ).rows;
      assert.equal(notes.length, 1);

      const attempts = (
        await admin.query(
          `select channel, status from public.lead_delivery_attempts where request_id = $1`,
          [made.request_id],
        )
      ).rows;
      assert.ok(attempts.some((a) => a.channel === 'in_app' && a.status === 'sent'));

      const lifecycle = (
        await admin.query(`select lifecycle::text as l from public.requests where id = $1`, [made.request_id])
      ).rows[0].l;
      assert.equal(lifecycle, 'OUTREACH');

      const timeline = (
        await call(as, ops, 'select public.admin_request_outreach_timeline($1) as r', [made.request_id])
      ).rows[0].r;
      assert.ok(Array.isArray(timeline.matches));
      assert.ok(timeline.matches.length >= 1);
      assert.ok(timeline.metrics);
      assert.ok(timeline.deliveryByChannel);
      assert.equal(timeline.leadsLive, true);

      await setLive(admin, false);
    },
  },
  {
    name: 'an area with no vendors logs unmet demand and escalates to NEEDS_ADMIN when leads are live',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p82-empty-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p82 empty') as r");

      await setLive(admin, true);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'whatsapp',
        buyerUserId: buyer,
        payload: { ...base(slug), locationSlug: 'nowhere-land-xyz' },
      });

      const lifecycle = (
        await admin.query(`select lifecycle::text as l from public.requests where id = $1`, [made.request_id])
      ).rows[0].l;
      assert.equal(lifecycle, 'NEEDS_ADMIN');

      const unmet = (
        await admin.query(
          `select category_slug, area_slug, type_slug, service_slug, matched_count
             from public.unmet_demand where request_id = $1`,
          [made.request_id],
        )
      ).rows;
      assert.equal(unmet.length, 1);
      assert.equal(unmet[0].matched_count, 0);
      assert.equal(unmet[0].category_slug, slug);
      assert.equal(unmet[0].service_slug, 's1');

      await setLive(admin, false);
    },
  },
  {
    name: 'matching and in-app leads still run when WhatsApp leads_live is off',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p82-dark-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p82 dark') as r");

      const vendor = await createVendor(admin, as, { status: 'approved' });
      await admin.query(
        `update public.vendor_profiles
            set category_slugs = array[$1]::text[], area_slugs = array['lekki']::text[]
          where id = $2`,
        [slug, vendor.profileId],
      );
      await linkVendorWhatsApp(admin, vendor, { lastInboundAt: new Date().toISOString() });

      await setLive(admin, false);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug),
      });

      const matches = (
        await admin.query(`select count(*)::int as n from public.request_matches where request_id = $1`, [
          made.request_id,
        ])
      ).rows[0].n;
      assert.ok(matches >= 1);

      const leads = (
        await admin.query(`select count(*)::int as n from public.vendor_leads where request_id = $1`, [
          made.request_id,
        ])
      ).rows[0].n;
      assert.ok(leads >= 1, 'hub-parity: in-app leads always land');

      const waAttempts = (
        await admin.query(
          `select status, reason from public.lead_delivery_attempts
            where request_id = $1 and channel = 'whatsapp'`,
          [made.request_id],
        )
      ).rows;
      assert.ok(waAttempts.some((a) => a.status === 'skipped' && a.reason === 'leads_not_live'));

      const leadIds = (
        await admin.query(`select id from public.vendor_leads where request_id = $1`, [made.request_id])
      ).rows.map((r) => r.id);
      const outbox = (
        await admin.query(
          `select count(*)::int as n from public.whatsapp_outbox
            where idempotency_key = any($1::text[])`,
          [leadIds.map((id) => `vendor-lead:${id}`)],
        )
      ).rows[0].n;
      assert.equal(outbox, 0, 'WhatsApp outbox must stay empty while leads_live is off');

      const lifecycle = (
        await admin.query(`select lifecycle::text as l from public.requests where id = $1`, [made.request_id])
      ).rows[0].l;
      assert.ok(['MATCHING', 'OUTREACH'].includes(lifecycle));
    },
  },
  {
    name: 'WhatsApp live enqueues an interactive outbox row when the customer-care window is open',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p99-wa-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p99 wa') as r");

      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      await admin.query(
        `update public.vendor_profiles
            set category_slugs = array[$1]::text[], area_slugs = array['lekki']::text[]
          where id = $2`,
        [slug, vendor.profileId],
      );
      const { identityId } = await linkVendorWhatsApp(admin, vendor, {
        lastInboundAt: new Date().toISOString(),
      });

      await setLive(admin, true);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug),
      });

      const lead = (
        await admin.query(
          `select id from public.vendor_leads
            where request_id = $1 and vendor_profile_id = $2`,
          [made.request_id, vendor.profileId],
        )
      ).rows[0];
      assert.ok(lead?.id);

      const outbox = (
        await admin.query(
          `select id, identity_id, status, payload
             from public.whatsapp_outbox
            where idempotency_key = $1`,
          [`vendor-lead:${lead.id}`],
        )
      ).rows;
      assert.equal(outbox.length, 1);
      assert.equal(outbox[0].identity_id, identityId);
      assert.equal(outbox[0].status, 'queued');
      assert.equal(outbox[0].payload?.kind, 'interactive_buttons');
      assert.equal(outbox[0].payload?.leadId, lead.id);

      const waAttempt = (
        await admin.query(
          `select status, reason from public.lead_delivery_attempts
            where lead_id = $1 and channel = 'whatsapp'
            order by created_at desc limit 1`,
          [lead.id],
        )
      ).rows[0];
      assert.equal(waAttempt.status, 'sent');
      assert.equal(waAttempt.reason, 'interactive_enqueued');

      await setLive(admin, false);
    },
  },
  {
    name: 'outside the window enqueues askalert_vendor_lead template when approved',
    async run({ admin, as }) {
      await admin.query(
        `update public.whatsapp_templates
            set status = 'approved'
          where name = 'askalert_vendor_lead' and language_code = 'en'`,
      );

      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p99-tpl-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p99 tpl') as r");

      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      await admin.query(
        `update public.vendor_profiles
            set category_slugs = array[$1]::text[], area_slugs = array['lekki']::text[]
          where id = $2`,
        [slug, vendor.profileId],
      );
      await linkVendorWhatsApp(admin, vendor, {
        lastInboundAt: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
      });

      await setLive(admin, true);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug),
      });

      const lead = (
        await admin.query(
          `select id from public.vendor_leads
            where request_id = $1 and vendor_profile_id = $2`,
          [made.request_id, vendor.profileId],
        )
      ).rows[0];
      const outbox = (
        await admin.query(
          `select payload from public.whatsapp_outbox where idempotency_key = $1`,
          [`vendor-lead:${lead.id}`],
        )
      ).rows[0];
      assert.equal(outbox.payload?.kind, 'template');
      assert.equal(outbox.payload?.notificationEvent, 'lead_alert');
      assert.equal(outbox.payload?.templateName, 'askalert_vendor_lead');
      assert.ok(outbox.payload?.templateValues?.lead_ref);

      const waAttempt = (
        await admin.query(
          `select reason from public.lead_delivery_attempts
            where lead_id = $1 and channel = 'whatsapp'
            order by created_at desc limit 1`,
          [lead.id],
        )
      ).rows[0];
      assert.equal(waAttempt.reason, 'template_enqueued');

      await setLive(admin, false);
    },
  },
  {
    name: 'instant quote is created on delivery when the rate card fits and the vendor opted in',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p99-iq-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p99 iq') as r");

      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      await admin.query(
        `update public.vendor_profiles
            set category_slugs = array[$1]::text[],
                area_slugs = array['lekki']::text[],
                instant_quote_opt_in = true
          where id = $2`,
        [slug, vendor.profileId],
      );
      const price = await seedVendorRate(admin, vendor.profileId, slug, 1750000);

      await setLive(admin, true);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug),
      });

      const match = (
        await admin.query(
          `select instant_quote_eligible, instant_quote_amount_minor
             from public.request_matches
            where request_id = $1 and vendor_profile_id = $2`,
          [made.request_id, vendor.profileId],
        )
      ).rows[0];
      assert.equal(match.instant_quote_eligible, true);
      assert.equal(match.instant_quote_amount_minor, price);

      const quotes = (
        await admin.query(
          `select kind, amount_minor, status, created_by_channel
             from public.quotes
            where request_id = $1 and vendor_profile_id = $2`,
          [made.request_id, vendor.profileId],
        )
      ).rows;
      assert.ok(quotes.some((q) => q.kind === 'instant' && q.amount_minor === price));

      const timeline = (
        await call(as, ops, 'select public.admin_request_outreach_timeline($1) as r', [made.request_id])
      ).rows[0].r;
      assert.ok(Array.isArray(timeline.quotes));
      assert.ok(timeline.quotes.some((q) => q.kind === 'instant' || q.amount_minor === price));

      await setLive(admin, false);
    },
  },
  {
    name: 'entitlement block skips WhatsApp and falls back to push with an admin record',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p99-ent-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p99 ent') as r");

      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      await admin.query(
        `update public.vendor_profiles
            set category_slugs = array[$1]::text[], area_slugs = array['lekki']::text[]
          where id = $2`,
        [slug, vendor.profileId],
      );
      await linkVendorWhatsApp(admin, vendor, { lastInboundAt: new Date().toISOString() });
      await admin.query(
        `insert into public.push_subscriptions (user_id, endpoint, keys)
         values ($1, $2, '{}'::jsonb)
         on conflict (user_id, endpoint) do nothing`,
        [vendor.userId, `https://push.test/${vendor.userId}`],
      );

      // Ensure free vendor plan, empty wallet, then burn monthly lead-alert allowance.
      await admin.query(
        `delete from public.subscriptions where user_id = $1 and mode = 'vendor'`,
        [vendor.userId],
      );
      await admin.query(
        `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
         values ($1, 'plan_vendor_free', 2, 'vendor', now() - interval '1 hour', now() + interval '30 days', 'active')`,
        [vendor.userId],
      );
      await admin.query(
        `insert into public.credit_wallets (user_id, mode, balance_minor)
         values ($1, 'vendor', 0)
         on conflict (user_id, mode) do update set balance_minor = 0`,
        [vendor.userId],
      );
      const limits = (
        await admin.query(
          `select limits from public.plan_versions
            where plan_id = 'plan_vendor_free' order by version desc limit 1`,
        )
      ).rows[0]?.limits;
      const leadLimit = Number(limits?.leadAlertsPerMonth ?? 20);
      for (let i = 0; i < leadLimit + 1; i += 1) {
        await svc(
          as,
          `select public.consume_entitlement($1, 'vendor', 'whatsapp_lead_alert',
             jsonb_build_object('kind', 'lead_alert'), $2) as r`,
          [vendor.userId, `p99-burn-${vendor.userId}-${i}`],
        );
      }

      await setLive(admin, true);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug),
      });

      const lead = (
        await admin.query(
          `select id from public.vendor_leads
            where request_id = $1 and vendor_profile_id = $2`,
          [made.request_id, vendor.profileId],
        )
      ).rows[0];
      assert.ok(lead?.id);

      const outbox = (
        await admin.query(
          `select count(*)::int as n from public.whatsapp_outbox where idempotency_key = $1`,
          [`vendor-lead:${lead.id}`],
        )
      ).rows[0].n;
      assert.equal(outbox, 0);

      const attempts = (
        await admin.query(
          `select channel, status, reason from public.lead_delivery_attempts where lead_id = $1`,
          [lead.id],
        )
      ).rows;
      assert.ok(
        attempts.some(
          (a) => a.channel === 'whatsapp' && a.status === 'skipped' && a.reason === 'entitlement_blocked',
        ),
      );
      // Migration 131: this fallback sends no push, so it is recorded as not attempted instead of sent.
      assert.ok(
        attempts.some((a) => a.channel === 'push' && a.status === 'not_attempted' && a.reason === 'no_vendor_push_path'),
        'push fallback must be recorded for admin',
      );

      await setLive(admin, false);
    },
  },
  {
    name: 'a signed-in buyer can send a request when a matched vendor gets a WhatsApp alert',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const slug = `p82-buyer-wa-${randomUUID().slice(0, 6)}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p82 buyer wa') as r");
      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      await linkVendorWhatsApp(admin, vendor, { lastInboundAt: new Date().toISOString() });
      await setLive(admin, true);
      try {
        const buyer = await newBuyer(admin);
        // As the app does it: signed in as the buyer, so the alert is charged to someone else.
        const made = (
          await as(signedIn(buyer), (c) =>
            c.query('select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as r', [
              slug,
              'lagos:lekki',
              JSON.stringify({ title: 'Leak', involvement: 'assist', structured: { typeSlug: 't1', items: [{ serviceSlug: 's1', quantity: 1 }] } }),
              25000000,
              null,
            ]),
          )
        ).rows[0].r;
        const lead = await admin.query('select 1 from public.vendor_leads where request_id = $1 and vendor_profile_id = $2', [
          made.request_id,
          vendor.profileId,
        ]);
        assert.equal(lead.rows.length, 1);
        // The buyer still cannot spend the vendor's allowance directly.
        await assert.rejects(
          as(signedIn(buyer), (c) =>
            c.query(`select public.consume_entitlement($1, 'vendor', 'whatsapp_lead_alert', '{}'::jsonb, $2)`, [
              vendor.userId,
              `direct-${buyer}`,
            ]),
          ),
          /forbidden/,
        );
      } finally {
        await setLive(admin, false);
      }
    },
  },
  {
    name: 'admin can read and write requests.leads_live with an audit row',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      await setLive(admin, false);
      const before = (
        await call(as, ops, 'select public.admin_get_leads_live() as r')
      ).rows[0].r;
      assert.equal(before.enabled, false);

      const turned = (
        await call(as, ops, 'select public.admin_set_leads_live(true) as r')
      ).rows[0].r;
      assert.equal(turned.enabled, true);

      const audit = (
        await admin.query(
          `select action, payload from public.audit_log
            where action = 'requests_leads_live_updated'
            order by created_at desc limit 1`,
        )
      ).rows[0];
      assert.ok(audit);
      assert.equal(audit.payload?.after, true);

      await call(as, ops, 'select public.admin_set_leads_live(false) as r');
    },
  },
  {
    name: 'second wave runs when wave 1 has no replies after the delay',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p82-wave-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p82 wave') as r");

      await admin.query(
        `insert into public.app_settings (key, value)
         values ('request.outreach', jsonb_build_object(
           'wave1Size', 1, 'wave2Size', 1, 'wave2DelayMinutes', 1,
           'dailyLeadCap', 20, 'secondWaveMinReplies', 1, 'widenNeighbourAreas', true
         ))
         on conflict (key) do update set value = excluded.value`,
      );

      const v1 = await createVendor(admin, as, { status: 'approved' });
      const v2 = await createVendor(admin, as, { status: 'approved' });
      for (const v of [v1, v2]) {
        await admin.query(
          `update public.vendor_profiles
              set category_slugs = array[$1]::text[], area_slugs = array['lekki']::text[]
            where id = $2`,
          [slug, v.profileId],
        );
      }

      await setLive(admin, true);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug),
      });

      const wave2selected = (
        await admin.query(
          `select count(*)::int as n from public.request_matches
            where request_id = $1 and wave = 2 and status = 'selected'`,
          [made.request_id],
        )
      ).rows[0].n;
      assert.ok(wave2selected >= 1, 'wave 2 candidates are reserved');

      await admin.query(
        `update public.missions set state_entered_at = timezone('utc', now()) - interval '2 minutes'
          where request_id = $1`,
        [made.request_id],
      );

      const ran = (await svc(as, 'select public.request_run_second_wave($1) as r', [made.request_id])).rows[0].r;
      assert.equal(ran.ran, true);
      assert.ok((ran.delivered ?? 0) >= 1);

      const wave2contacted = (
        await admin.query(
          `select count(*)::int as n from public.request_matches
            where request_id = $1 and wave = 2 and status = 'contacted'`,
          [made.request_id],
        )
      ).rows[0].n;
      assert.ok(wave2contacted >= 1);

      await admin.query(
        `insert into public.app_settings (key, value)
         values ('request.outreach', jsonb_build_object(
           'wave1Size', 3, 'wave2Size', 3, 'wave2DelayMinutes', 30,
           'dailyLeadCap', 20, 'secondWaveMinReplies', 1, 'widenNeighbourAreas', true
         ))
         on conflict (key) do update set value = excluded.value`,
      );
      await setLive(admin, false);
    },
  },
  {
    name: 'admin widen calls the shared widen function and records an explanation',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p82-widen-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p82 widen') as r");

      const vendor = await createVendor(admin, as, { status: 'approved' });
      await admin.query(
        `update public.vendor_profiles
            set category_slugs = array[$1]::text[], area_slugs = array['lekki']::text[]
          where id = $2`,
        [slug, vendor.profileId],
      );

      await setLive(admin, true);
      const buyer = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug),
      });
      // Leave headroom under the free-plan vendorsPerRequest cap (4).
      await admin.query('update public.missions set top_n = 2 where request_id = $1', [made.request_id]);

      const widened = (
        await call(as, ops, "select public.admin_resize_request_search($1, 'widen', 1, 'need more quotes') as r", [
          made.request_id,
        ])
      ).rows[0].r;
      assert.equal(widened.ok, true);
      assert.equal(widened.live, true);

      const events = (
        await admin.query(
          `select kind, data from public.request_events where request_id = $1 and kind = 'widened'`,
          [made.request_id],
        )
      ).rows;
      assert.ok(events.length >= 1);
      assert.match(String(events[0].data?.explanation ?? ''), /nearby areas|widened/i);

      await setLive(admin, false);
    },
  },
  {
    name: 'lead payloads never keep phone or email keys',
    async run({ admin }) {
      const cleaned = (
        await admin.query(
          `select public.request_sanitize_lead_payload($1::jsonb) as p`,
          [JSON.stringify({ summary: 'ok', phone: '+234', buyerEmail: 'a@b.c', budgetMaxMinor: 1 })],
        )
      ).rows[0].p;
      assert.equal(cleaned.summary, 'ok');
      assert.equal(cleaned.budgetMaxMinor, 1);
      assert.equal(cleaned.phone, undefined);
      assert.equal(cleaned.buyerEmail, undefined);
    },
  },
  {
    name: 'the TypeScript outreach helpers and the seeded defaults agree on wave sizes',
    async run({ admin }) {
      const src = readMatchingSource();
      assert.match(src, /wave1Size:\s*3/);
      assert.match(src, /wave2Size:\s*3/);
      assert.match(src, /dailyLeadCap:\s*20/);
      const settings = (await admin.query('select public.request_outreach_settings() as s')).rows[0].s;
      assert.equal(settings.wave1Size, 3);
      assert.equal(settings.dailyLeadCap, 20);
    },
  },
];
