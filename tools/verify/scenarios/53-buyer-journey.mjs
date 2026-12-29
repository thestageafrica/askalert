import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor } from '../helpers.mjs';
import { clearTestCatalog } from '../p13x-fixtures.mjs';

export const title = 'Prompt 64 buyer journey: requests, offers, bookings, saved vendors, payments, reviews, claims, support';

async function createBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [
    userId,
    `${userId}@buyer.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'Test Buyer', '+2348011112222')
     on conflict (id) do nothing`,
    [userId],
  );
  return userId;
}

/** Prompt 81: a request needs at least one service. Before any catalog is published, any slug is accepted. */
const ITEMS = { items: [{ serviceSlug: 'kitchen-leak', quantity: 1, attributes: {} }] };

export async function setup({ admin }) {
  await clearTestCatalog(admin);
  return {};
}

export const tests = [
  {
    name: 'buyer creates a request, sees it in buyer_list_requests, and another buyer cannot cancel it',
    async run({ admin, as }) {
      const buyer = await createBuyer(admin);
      const stranger = await createBuyer(admin);

      const { rows } = await as({ role: 'authenticated', sub: buyer }, (c) =>
        c.query(
          `select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`,
          [
            'home-care',
            'lagos:lekki',
            JSON.stringify({ title: 'Kitchen leak', categoryName: 'Home care', structured: ITEMS }),
            500000,
            2500000,
          ],
        ),
      );
      const created = rows[0].res;
      assert.ok(created.request_id);
      assert.ok(created.mission_id);
      assert.match(created.request_ref, /^ASK-[A-F0-9]{8}$/);

      // Appears in buyer_list_requests
      const list = await as({ role: 'authenticated', sub: buyer }, (c) =>
        c.query('select public.buyer_list_requests() as items'),
      );
      const found = list.rows[0].items.find((x) => x.id === created.request_id);
      assert.ok(found, 'created request must appear in buyer_list_requests');
      assert.equal(found.mission_status, 'SEARCHING');

      // Stranger cannot cancel it
      await assert.rejects(
        () =>
          as({ role: 'authenticated', sub: stranger }, (c) =>
            c.query('select public.buyer_cancel_request($1, $2)', [created.request_id, 'nope']),
          ),
        /not_found/,
      );

      // Owner can cancel it before booking
      const cancelled = await as({ role: 'authenticated', sub: buyer }, (c) =>
        c.query('select public.buyer_cancel_request($1, $2) as res', [
          created.request_id,
          'Changed plans',
        ]),
      );
      assert.equal(cancelled.rows[0].res.status, 'cancelled');
    },
  },
  {
    name: 'buyer accepts an offer, confirms job done after payment, and leaves a review and claim',
    async run({ admin, as }) {
      const buyer = await createBuyer(admin);
      const vendor = await createVendor(admin, as);
      await admin.query(
        `insert into public.profiles (id, display_name, phone_e164)
         values ($1, 'Test Vendor', '+2348099998888')
         on conflict (id) do nothing`,
        [vendor.userId],
      );

      const created = (
        await as({ role: 'authenticated', sub: buyer }, (c) =>
          c.query(`select public.buyer_create_request('home-care', 'lagos:lekki', $1::jsonb, null, null) as res`, [
            JSON.stringify({ structured: ITEMS }),
          ]),
        )
      ).rows[0].res;

      const offerId = (
        await admin.query(
          `insert into public.offers (mission_id, vendor_profile_id, vendor_user_id, amount_minor, message)
           values ($1, $2, $3, 4500000, 'Can visit tomorrow morning.')
           returning id`,
          [created.mission_id, vendor.profileId, vendor.userId],
        )
      ).rows[0].id;

      // Accept offer -> booking created in awaiting_payment
      const accepted = (
        await as({ role: 'authenticated', sub: buyer }, (c) =>
          c.query('select public.buyer_accept_offer($1) as res', [offerId]),
        )
      ).rows[0].res;
      assert.ok(accepted.booking_id);
      assert.equal(accepted.total_minor, 4500000);

      // Cannot confirm job done before payment
      await assert.rejects(
        () =>
          as({ role: 'authenticated', sub: buyer }, (c) =>
            c.query('select public.buyer_confirm_job_done($1)', [accepted.booking_id]),
          ),
        /booking_not_paid/,
      );

      // Simulate payment settlement and a vendor who marked the job done -> confirm job done succeeds
      await admin.query(`update public.bookings set status = 'paid', current_stage = 'service', vendor_marked_done_at = now() where id = $1`, [
        accepted.booking_id,
      ]);
      const done = (
        await as({ role: 'authenticated', sub: buyer }, (c) =>
          c.query('select public.buyer_confirm_job_done($1) as res', [accepted.booking_id]),
        )
      ).rows[0].res;
      assert.equal(done.status, 'completed');

      // Buyer saves vendor, writes review, opens warranty claim, opens support ticket
      await as({ role: 'authenticated', sub: buyer }, (c) =>
        c.query(
          'insert into public.saved_vendors (buyer_user_id, vendor_profile_id) values ($1, $2)',
          [buyer, vendor.profileId],
        ),
      );
      await as({ role: 'authenticated', sub: buyer }, (c) =>
        c.query(
          "select public.buyer_submit_review($1, 5, 'Clean work and on time.')",
          [accepted.booking_id],
        ),
      );
      await as({ role: 'authenticated', sub: buyer }, (c) =>
        c.query(
          `insert into public.claims (request_id, booking_id, buyer_user_id, vendor_profile_id, kind, summary)
           values ($1, $2, $3, $4, 'warranty_fault_returned', 'Tap started dripping again two days later.')`,
          [created.request_id, accepted.booking_id, buyer, vendor.profileId],
        ),
      );
      await as({ role: 'authenticated', sub: buyer }, (c) =>
        c.query(
          `insert into public.support_tickets (user_id, category, subject, message)
           values ($1, 'request', 'Need invoice copy', 'Please help me download my receipt for this plumbing job.')`,
          [buyer],
        ),
      );

      const ops = await createAdmin(admin, 'admin_operations');
      const ticket = (await admin.query('select id from public.support_tickets where user_id = $1', [buyer])).rows;
      assert.equal(ticket.length, 1);
      // Staff see it through the recorded support queue, not by reading the table.
      const direct = await as({ role: 'authenticated', sub: ops.userId }, (c) =>
        c.query('select id from public.support_tickets where user_id = $1', [buyer]),
      );
      assert.equal(direct.rows.length, 0);
      const queue = await as({ role: 'authenticated', sub: ops.userId }, (c) => c.query("select public.admin_list_support_cases('open') as r"));
      assert.ok(JSON.stringify(queue.rows).includes(ticket[0].id));
    },
  },
];
