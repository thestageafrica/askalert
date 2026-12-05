import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title =
  'Prompt 82: matching and outreach (matches, waves, leads, unmet demand, delivery log)';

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
    name: 'matching still runs when leads are not live, but no vendor_leads are created',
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
      assert.equal(leads, 0);

      const lifecycle = (
        await admin.query(`select lifecycle::text as l from public.requests where id = $1`, [made.request_id])
      ).rows[0].l;
      assert.equal(lifecycle, 'MATCHING');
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
