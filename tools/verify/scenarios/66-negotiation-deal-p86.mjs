import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 86: negotiation policy, ceiling secrecy, deal agree race';

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

const catalogDoc = (slug) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
});

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [
    userId,
    `${userId}@p86.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P86 Buyer', $2)
     on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function seedRequest(admin, as, buyerUserId) {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p86-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(catalogDoc(slug)),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p86 negotiation') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyerUserId }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title: 'Negotiate laundry',
          involvement: 'assist',
          structured: {
            typeSlug: 't1',
            items: [{ serviceSlug: 's1', quantity: 1, attributes: {} }],
          },
        }),
        40_000_00,
        60_000_00,
      ]),
    )
  ).rows[0].res;
  return { ...created, slug };
}

async function seedLead(admin, { missionId, requestId, vendorProfileId }) {
  const leadRef = `lead:p86:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"Negotiate"}'::jsonb,
             timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: 'ceiling blocks counters; agree creates one deal and booking; second accept loses',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const vendorB = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);
      assert.ok(created.request_id);
      assert.ok(created.mission_id);

      const settings = await call(
        as,
        buyer,
        'select public.buyer_upsert_negotiation_settings($1, $2::jsonb) as r',
        [
          created.request_id,
          JSON.stringify({
            ceilingMinor: 60_000_00,
            targetMinor: 50_000_00,
            maxRounds: 3,
            vendorsMayLearnTarget: false,
          }),
        ],
      );
      assert.equal(settings.rows[0].r.ceilingMinor, 60_000_00);

      const leadId = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendor.profileId,
      });
      const leadB = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendorB.profileId,
      });

      const quote = (
        await call(
          as,
          vendor,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'First quote', null, 48, 'app') as r`,
          [leadId, 80_000_00],
        )
      ).rows[0].r;
      assert.ok(quote.quote_id);
      const quoteB = (
        await call(
          as,
          vendorB,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'Alt quote', null, 48, 'app') as r`,
          [leadB, 54_000_00],
        )
      ).rows[0].r;
      assert.ok(quoteB.quote_id);

      const blocked = (
        await call(
          as,
          buyer,
          'select public.negotiation_propose_counter($1, $2, $3, $4, false) as r',
          [created.request_id, vendor.profileId, 65_000_00, 'Can you do 65000?'],
        )
      ).rows[0].r;
      assert.equal(blocked.ok, false);
      assert.equal(blocked.code, 'above_ceiling');

      const okCounter = (
        await call(
          as,
          buyer,
          'select public.negotiation_propose_counter($1, $2, $3, $4, false) as r',
          [
            created.request_id,
            vendor.profileId,
            55_000_00,
            'Can you meet fifty-five thousand for the same scope?',
          ],
        )
      ).rows[0].r;
      assert.equal(okCounter.ok, true);

      await admin.query(
        `update public.quotes set amount_minor = 5500000, status = 'sent' where id = $1`,
        [quote.quote_id],
      );

      const deal = (
        await call(as, buyer, 'select public.negotiation_agree_deal($1) as r', [quote.quote_id])
      ).rows[0].r;
      assert.ok(deal.deal_id);
      assert.ok(deal.booking_id);

      // Same quote re-agree is idempotent (P104); a second vendor's quote must lose the race.
      const sameAgain = (
        await call(as, buyer, 'select public.negotiation_agree_deal($1) as r', [quote.quote_id])
      ).rows[0].r;
      assert.equal(sameAgain.idempotent || sameAgain.booking_id === deal.booking_id, true);

      let secondFailed = false;
      try {
        await call(as, buyer, 'select public.negotiation_agree_deal($1) as r', [quoteB.quote_id]);
      } catch (error) {
        secondFailed = /already_booked|quote_not_acceptable|offer_not_pending/i.test(
          String(error?.message ?? error),
        );
      }
      assert.equal(secondFailed, true);

      const timeline = (
        await call(as, buyer, 'select public.negotiation_list_for_request($1) as r', [
          created.request_id,
        ])
      ).rows[0].r;
      assert.ok((timeline.sessions ?? []).length >= 1);
      assert.equal(timeline.settings.vendorsMayLearnTarget, false);
    },
  },
];
