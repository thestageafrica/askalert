import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 87: buyer feedback milestones, choose, mute, two reminders then park';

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
    `${userId}@p87.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P87 Buyer', $2)
     on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function seedRequest(admin, as, buyerUserId) {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p87-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(catalogDoc(slug)),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p87 feedback') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyerUserId }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title: 'Laundry feedback loop',
          involvement: 'autopilot',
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
  return { ...created, slug, ops };
}

async function seedLead(admin, { missionId, requestId, vendorProfileId }) {
  const leadRef = `lead:p87:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"Feedback"}'::jsonb,
             timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: 'fanout, timeline, choose-2 booking, mute skip, two reminders then park',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendorA = await createVendor(admin, as, { status: 'approved' });
      const vendorB = await createVendor(admin, as, { status: 'approved' });
      const vendorC = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);
      assert.ok(created.request_id);

      // Milestone: request received should have been recorded on create (created event).
      const deliveriesAfterCreate = (
        await admin.query(
          `select count(*)::int as n from public.buyer_update_deliveries
            where request_id = $1 and milestone = 'request_received'`,
          [created.request_id],
        )
      ).rows[0].n;
      assert.ok(deliveriesAfterCreate >= 1, 'request_received fan-out');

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
      const leadC = await seedLead(admin, {
        missionId: created.mission_id,
        requestId: created.request_id,
        vendorProfileId: vendorC.profileId,
      });

      const quoteA = (
        await call(
          as,
          vendorA,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'A', null, 48, 'app') as r`,
          [leadA, 50_000_00],
        )
      ).rows[0].r;
      const quoteB = (
        await call(
          as,
          vendorB,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'B', null, 48, 'app') as r`,
          [leadB, 45_000_00],
        )
      ).rows[0].r;
      const quoteC = (
        await call(
          as,
          vendorC,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'C', null, 48, 'app') as r`,
          [leadC, 55_000_00],
        )
      ).rows[0].r;
      assert.ok(quoteA.quote_id && quoteB.quote_id && quoteC.quote_id);

      const shortlist = (
        await admin.query(`select public.service_mark_shortlist_ready($1) as r`, [
          created.request_id,
        ])
      ).rows[0].r;
      assert.equal(shortlist.ok, true);
      assert.equal(shortlist.quote_ids.length, 3);
      // Cheapest first → Choose 2 is the middle by amount: 45k, 50k, 55k → choice 2 = 50k (A)
      assert.equal(shortlist.quote_ids[0], quoteB.quote_id);
      assert.equal(shortlist.quote_ids[1], quoteA.quote_id);

      const timeline = (
        await call(as, buyer, 'select public.buyer_list_request_timeline($1) as r', [
          created.request_id,
        ])
      ).rows[0].r;
      assert.equal(timeline.now.next_action_kind, 'compare');
      assert.ok(
        timeline.events.some((e) => e.kind === 'shortlist_ready'),
        'timeline includes shortlist_ready',
      );

      const shortlistDeliveries = (
        await admin.query(
          `select channel, status from public.buyer_update_deliveries
            where request_id = $1 and milestone = 'shortlist_ready'
            order by channel`,
          [created.request_id],
        )
      ).rows;
      assert.ok(shortlistDeliveries.some((d) => d.channel === 'in_app'));
      assert.ok(shortlistDeliveries.some((d) => d.channel === 'whatsapp'));

      // Mute: further fan-out marks non-in_app as muted
      await call(as, buyer, 'select public.buyer_mute_request($1, true) as r', [
        created.request_id,
      ]);
      const mutedFanout = (
        await admin.query(
          `select public.buyer_fanout_milestone($1, 'negotiation_update', '{}'::jsonb, false) as r`,
          [created.request_id],
        )
      ).rows[0].r;
      assert.equal(mutedFanout.muted, true);
      const mutedRow = (
        await admin.query(
          `select status from public.buyer_update_deliveries
            where request_id = $1 and milestone = 'negotiation_update' and channel = 'whatsapp'
            order by created_at desc limit 1`,
          [created.request_id],
        )
      ).rows[0];
      assert.equal(mutedRow.status, 'muted');

      await call(as, buyer, 'select public.buyer_mute_request($1, false) as r', [
        created.request_id,
      ]);

      // Choose 2 via the same path WhatsApp uses (service) → booking
      const accepted = (
        await admin.query(
          `select public.service_buyer_accept_quote_choice($1, 2, $2) as r`,
          [created.request_id, buyer],
        )
      ).rows[0].r;
      assert.equal(accepted.quote_id, quoteA.quote_id);
      assert.ok(accepted.booking_id);

      // Fresh request for reminder → park path (no accept)
      const buyer2 = await newBuyer(admin);
      const created2 = await seedRequest(admin, as, buyer2);
      const vendorD = await createVendor(admin, as, { status: 'approved' });
      const leadD = await seedLead(admin, {
        missionId: created2.mission_id,
        requestId: created2.request_id,
        vendorProfileId: vendorD.profileId,
      });
      await call(
        as,
        vendorD,
        `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'D', null, 48, 'app') as r`,
        [leadD, 40_000_00],
      );
      await admin.query(`select public.service_mark_shortlist_ready($1)`, [
        created2.request_id,
      ]);
      await admin.query(
        `update public.requests
            set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
                  || jsonb_build_object(
                       'shortlistReminders', 0,
                       'lastNudgeAtByMilestone', jsonb_build_object(
                         'shortlist_reminder',
                         (timezone('utc', now()) - interval '25 hours')::text
                       )
                     )
          where id = $1`,
        [created2.request_id],
      );
      const tick1 = (
        await admin.query(
          `select public.request_run_shortlist_reminders(interval '24 hours') as r`,
        )
      ).rows[0].r;
      assert.ok(tick1.reminded >= 1);

      await admin.query(
        `update public.requests
            set buyer_feedback = buyer_feedback
              || jsonb_build_object(
                   'lastNudgeAtByMilestone',
                   coalesce(buyer_feedback->'lastNudgeAtByMilestone', '{}'::jsonb)
                     || jsonb_build_object(
                          'shortlist_reminder',
                          (timezone('utc', now()) - interval '25 hours')::text
                        )
                 )
          where id = $1`,
        [created2.request_id],
      );
      const tick2 = (
        await admin.query(
          `select public.request_run_shortlist_reminders(interval '24 hours') as r`,
        )
      ).rows[0].r;
      assert.ok(tick2.reminded >= 1);

      const reminders = (
        await admin.query(
          `select (buyer_feedback->>'shortlistReminders')::int as n
             from public.requests where id = $1`,
          [created2.request_id],
        )
      ).rows[0].n;
      assert.equal(reminders, 2);

      await admin.query(
        `update public.requests
            set buyer_feedback = buyer_feedback
              || jsonb_build_object(
                   'lastNudgeAtByMilestone',
                   coalesce(buyer_feedback->'lastNudgeAtByMilestone', '{}'::jsonb)
                     || jsonb_build_object(
                          'shortlist_reminder',
                          (timezone('utc', now()) - interval '25 hours')::text
                        )
                 )
          where id = $1`,
        [created2.request_id],
      );
      const tick3 = (
        await admin.query(
          `select public.request_run_shortlist_reminders(interval '24 hours') as r`,
        )
      ).rows[0].r;
      assert.ok(tick3.parked >= 1);

      const parked = (
        await admin.query(
          `select (buyer_feedback->>'parked')::boolean as parked
             from public.requests where id = $1`,
          [created2.request_id],
        )
      ).rows[0].parked;
      assert.equal(parked, true);

      const reopen = (
        await call(as, buyer2, 'select public.buyer_reopen_request($1) as r', [
          created2.request_id,
        ])
      ).rows[0].r;
      assert.equal(reopen.parked, false);

      const adminLog = (
        await call(as, created.ops, 'select public.admin_list_buyer_deliveries($1) as r', [
          created.request_id,
        ])
      ).rows[0].r;
      assert.ok(adminLog.deliveries.length >= 1);

      // Update the buyer writes a delivery row
      await call(
        as,
        created.ops,
        'select public.admin_message_request_buyer($1, $2) as r',
        [created.request_id, 'Please check your quotes when you can.'],
      );
      const adminDelivery = (
        await admin.query(
          `select count(*)::int as n from public.buyer_update_deliveries
            where request_id = $1 and milestone = 'admin_update'`,
          [created.request_id],
        )
      ).rows[0].n;
      assert.ok(adminDelivery >= 1);
    },
  },
];
