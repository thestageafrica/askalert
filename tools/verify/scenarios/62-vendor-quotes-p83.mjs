import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 83: vendor quotes (RLS, send, accept race, channel parity, expiry)';

const call = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@p83.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P83 Buyer', $2) on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

const catalogDoc = (slug) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
});

async function seedRequest(admin, as, buyerUserId, categorySlug = null) {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = categorySlug ?? `p83-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(catalogDoc(slug))]);
  await call(as, ops, "select public.admin_catalog_publish('p83 quotes') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyerUserId }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title: 'Kitchen leak',
          structured: {
            typeSlug: 't1',
            items: [{ serviceSlug: 's1', quantity: 1, attributes: {} }],
          },
        }),
        500_000,
        2_500_000,
      ]),
    )
  ).rows[0].res;
  return created;
}

async function seedLead(admin, { missionId, requestId, vendorProfileId }) {
  const leadRef = `lead:p83:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"Fix leak"}'::jsonb, timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: 'RLS: vendors and buyers see only their quotes; strangers see none',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const stranger = await newBuyer(admin);
      const created = await seedRequest(admin, as, buyer);
      const leadId = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendor.profileId,
      });

      const sent = (
        await call(
          as,
          vendor,
          `select public.vendor_send_quote($1, 'rate_card', 4500000, '{"labour":4500000}'::jsonb, 'Rate card price', null, 48, 'app') as r`,
          [leadId],
        )
      ).rows[0].r;
      assert.ok(sent.quote_id);

      const vendorRows = (
        await call(as, vendor, `select id from public.quotes where request_id = $1`, [created.request_id])
      ).rows;
      assert.equal(vendorRows.length, 1);

      const buyerRows = (
        await as({ role: 'authenticated', sub: buyer }, (c) =>
          c.query(`select id from public.quotes where request_id = $1`, [created.request_id]),
        )
      ).rows;
      assert.equal(buyerRows.length, 1);

      const strangerRows = (
        await as({ role: 'authenticated', sub: stranger }, (c) =>
          c.query(`select id from public.quotes where request_id = $1`, [created.request_id]),
        )
      ).rows;
      assert.equal(strangerRows.length, 0);
    },
  },
  {
    name: 'vendor sends rate_card (app) and custom (whatsapp); buyer_get_request lists both; channel parity',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendorA = await createVendor(admin, as, { status: 'approved' });
      const vendorB = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);
      const leadA = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendorA.profileId,
      });
      const leadB = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendorB.profileId,
      });

      await call(
        as,
        vendorA,
        `select public.vendor_send_quote($1, 'rate_card', 4200000, '{}'::jsonb, 'Rate card', null, 48, 'app')`,
        [leadA],
      );
      await call(
        as,
        vendorB,
        `select public.vendor_send_quote($1, 'custom', 3900000, '{"parts":100000,"labour":3800000}'::jsonb, 'Custom on WhatsApp', null, 24, 'whatsapp')`,
        [leadB],
      );

      const detail = (
        await as({ role: 'authenticated', sub: buyer }, (c) =>
          c.query(`select public.buyer_get_request($1) as r`, [created.request_id]),
        )
      ).rows[0].r;

      assert.equal(detail.quotes.length, 2);
      const channels = detail.quotes.map((q) => q.created_by_channel).sort();
      assert.deepEqual(channels, ['app', 'whatsapp']);
      assert.ok(detail.offers.length >= 2, 'offer bridge rows exist');
    },
  },
  {
    name: 'buyer_accept_quote creates one booking, closes other quotes, double-accept loses race',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendorA = await createVendor(admin, as, { status: 'approved' });
      const vendorB = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);
      const leadA = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendorA.profileId,
      });
      const leadB = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendorB.profileId,
      });

      const quoteA = (
        await call(
          as,
          vendorA,
          `select public.vendor_send_quote($1, 'rate_card', 4000000, '{}'::jsonb, 'A', null, 48, 'app') as r`,
          [leadA],
        )
      ).rows[0].r;
      const quoteB = (
        await call(
          as,
          vendorB,
          `select public.vendor_send_quote($1, 'custom', 4100000, '{}'::jsonb, 'B', null, 48, 'whatsapp') as r`,
          [leadB],
        )
      ).rows[0].r;

      const accepted = (
        await as({ role: 'authenticated', sub: buyer }, (c) =>
          c.query(`select public.buyer_accept_quote($1) as r`, [quoteA.quote_id]),
        )
      ).rows[0].r;
      assert.ok(accepted.booking_id);
      assert.equal(accepted.total_minor, 4000000);

      const bookings = (
        await admin.query(`select count(*)::int as n from public.bookings where mission_id = $1`, [
          created.mission_id,
        ])
      ).rows[0].n;
      assert.equal(bookings, 1);

      const quoteRows = (
        await admin.query(`select status from public.quotes where request_id = $1 order by amount_minor`, [
          created.request_id,
        ])
      ).rows;
      assert.equal(quoteRows.filter((q) => q.status === 'accepted').length, 1);
      assert.equal(quoteRows.filter((q) => q.status === 'withdrawn').length, 1);

      await assert.rejects(
        () =>
          as({ role: 'authenticated', sub: buyer }, (c) =>
            c.query(`select public.buyer_accept_quote($1)`, [quoteB.quote_id]),
          ),
        /quote_not_acceptable|already_booked|offer_not_pending/,
      );

      const mission = (
        await admin.query(`select status::text as s from public.missions where id = $1`, [created.mission_id])
      ).rows[0].s;
      assert.equal(mission, 'BOOKED');
    },
  },
  {
    name: 'vendor_revise_quote before accept increments revision; quote_expire_due expires stale quotes',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);
      const leadId = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendor.profileId,
      });
      const sent = (
        await call(
          as,
          vendor,
          `select public.vendor_send_quote($1, 'custom', 3000000, '{}'::jsonb, 'v1', null, 1, 'app') as r`,
          [leadId],
        )
      ).rows[0].r;

      const revised = (
        await call(
          as,
          vendor,
          `select public.vendor_revise_quote($1, 3200000, '{}'::jsonb, 'v2', 'app') as r`,
          [sent.quote_id],
        )
      ).rows[0].r;
      assert.equal(revised.revision, 2);

      await admin.query(
        `update public.quotes set valid_until = timezone('utc', now()) - interval '5 minutes' where id = $1`,
        [sent.quote_id],
      );
      const expired = (await svc(as, `select public.quote_expire_due() as r`)).rows[0].r;
      assert.ok(expired.expired >= 1);
      const st = (
        await admin.query(`select status from public.quotes where id = $1`, [sent.quote_id])
      ).rows[0].status;
      assert.equal(st, 'expired');
    },
  },
  {
    name: 'vendor_list_leads and vendor_dashboard_stats read real lead and quote counts',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);
      const leadId = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendor.profileId,
      });
      await call(
        as,
        vendor,
        `select public.vendor_send_quote($1, 'rate_card', 5000000, '{}'::jsonb, 'Hello', null, 48, 'app')`,
        [leadId],
      );

      const leads = (await call(as, vendor, `select public.vendor_list_leads() as items`)).rows[0].items;
      assert.ok(leads.length >= 1);
      assert.equal(leads[0].status, 'quoted');

      const stats = (await call(as, vendor, `select public.vendor_dashboard_stats() as s`)).rows[0].s;
      assert.ok(stats.quotes_sent >= 1);
    },
  },
];