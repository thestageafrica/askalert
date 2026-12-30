import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Prompt 100: buyer quote notify drain, notifications RPC, honest quotes';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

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
    `${userId}@p100.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P100 Buyer', $2)
     on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function seedRequest(admin, as, buyerUserId) {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p100-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(catalogDoc(slug)),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p100 notify') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyerUserId }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title: 'Laundry quote notify',
          involvement: 'relay',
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
  const leadRef = `lead:p100:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"Notify"}'::jsonb,
             timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: 'static: process-jobs drain, consume_entitlement, quote card helpers',
    async run() {
      const index = readFileSync(
        join(repoRoot, 'supabase/functions/process-jobs/index.ts'),
        'utf8',
      );
      const drain = readFileSync(
        join(repoRoot, 'supabase/functions/process-jobs/buyer-deliveries.ts'),
        'utf8',
      );
      const card = readFileSync(
        join(repoRoot, 'packages/channels/src/whatsapp/buyer-quote-delivery.ts'),
        'utf8',
      );
      const store = readFileSync(
        join(repoRoot, 'apps/web/src/lib/app/notifications-store.tsx'),
        'utf8',
      );
      assert.match(index, /drainBuyerUpdateDeliveries/);
      assert.match(drain, /consume_entitlement/);
      assert.match(drain, /claim_buyer_update_deliveries/);
      assert.match(drain, /buyerQuoteOutboxPayload|buildBuyerQuoteCardPayload/);
      assert.match(card, /decideBuyerQuoteDelivery/);
      assert.match(card, /window_open/);
      assert.match(card, /free_nudge/);
      assert.match(card, /askalert_quotes_ready/);
      assert.doesNotMatch(store, /n_seed_quote/);
      assert.match(store, /listRemoteNotifications/);
    },
  },
  {
    name: 'fanout queues channels; drain idempotent; notifications RPC; honest quotes',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendorA = await createVendor(admin, as, { status: 'approved' });
      const vendorB = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);
      assert.ok(created.request_id);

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
        `select public.vendor_send_quote($1, 'custom', $2, '{"slotLabel":"Tomorrow 10am"}'::jsonb, 'First', null, 48, 'app') as r`,
        [leadA, 50_000_00],
      );
      await call(
        as,
        vendorB,
        `select public.vendor_send_quote($1, 'rate_card', $2, '{}'::jsonb, 'Second', null, 24, 'app') as r`,
        [leadB, 45_000_00],
      );

      const queued = (
        await admin.query(
          `select channel, status, milestone, notification_id
             from public.buyer_update_deliveries
            where request_id = $1
              and milestone in ('first_quote', 'quotes_ready', 'vendor_offer')
              and channel in ('push', 'whatsapp', 'email')
            order by channel, milestone`,
          [created.request_id],
        )
      ).rows;
      assert.ok(queued.length >= 3, 'quote milestones queue push/wa/email');
      // Migration 100: the vendor_offer notice carries push and WhatsApp for a quote; first_quote and quotes_ready keep email.
      // Since migration 106 the first offer's email is the first_quote one, so its vendor_offer email row is skipped.
      assert.ok(
        queued.every((r) => r.status === 'queued' || (r.milestone !== 'vendor_offer' && r.channel !== 'email' && r.status === 'skipped') || (r.milestone === 'vendor_offer' && r.channel === 'email')),
        'non-in_app channels start queued (or stand down for vendor_offer)',
      );
      assert.ok(queued.some((r) => r.milestone === 'vendor_offer' && r.channel === 'whatsapp' && r.status === 'queued'), 'vendor_offer queues WhatsApp');
      assert.ok(queued.filter((r) => r.channel === 'email' && r.milestone !== 'vendor_offer').every((r) => r.status === 'queued'), 'email stays queued');
      const offerEmails = await admin.query(
        "select status, reason from public.buyer_update_deliveries where request_id = $1 and milestone = 'vendor_offer' and channel = 'email' order by status",
        [created.request_id],
      );
      assert.deepEqual(offerEmails.rows, [{ status: 'queued', reason: null }, { status: 'skipped', reason: 'first_quote_email' }], 'the second vendor’s offer is emailed');
      assert.ok(
        queued.some((r) => r.notification_id),
        'deliveries link to in-app notification',
      );

      // Finish by known ids for this request. A global claim(50) can miss them when
      // earlier scenarios left a large queued backlog in the same verify run.
      const deliveryIds = (
        await admin.query(
          `select id from public.buyer_update_deliveries
            where request_id = $1
              and channel in ('push', 'whatsapp', 'email')
              and status = 'queued'
            order by created_at asc`,
          [created.request_id],
        )
      ).rows.map((r) => r.id);
      assert.ok(deliveryIds.length >= 1, 'queued channel deliveries exist to drain');

      const claimed1 = (await svc(as, `select public.claim_buyer_update_deliveries(50) as r`))
        .rows[0].r;
      assert.ok(Array.isArray(claimed1));
      assert.ok(claimed1.length >= 1, 'claim returns rows');

      for (const id of deliveryIds) {
        await svc(
          as,
          `select public.finish_buyer_update_delivery($1, 'sent', 'test_sent', null, '{}'::jsonb)`,
          [id],
        );
      }

      const claimed2 = (await svc(as, `select public.claim_buyer_update_deliveries(50) as r`))
        .rows[0].r;
      const again = (claimed2 ?? []).filter((r) => r.request_id === created.request_id);
      assert.equal(again.length, 0, 'drain is idempotent — sent rows are not reclaimed');

      const notifs = (
        await call(as, buyer, 'select public.buyer_list_notifications(20, 0) as r')
      ).rows[0].r;
      assert.ok(notifs.unread_count >= 1);
      assert.ok(notifs.items.some((n) => n.event_type === 'quotes_ready'));
      const firstId = notifs.items[0].id;
      await call(as, buyer, 'select public.buyer_mark_notification_read($1) as r', [firstId]);
      const afterRead = (
        await call(as, buyer, 'select public.buyer_list_notifications(20, 0) as r')
      ).rows[0].r;
      assert.ok(afterRead.unread_count < notifs.unread_count);

      const detail = (
        await call(as, buyer, 'select public.buyer_get_request($1) as r', [created.request_id])
      ).rows[0].r;
      assert.ok(detail.quotes.length >= 2);
      for (const q of detail.quotes) {
        assert.equal(q.recommended, false);
        assert.ok(q.rating === null || typeof q.rating === 'number');
        assert.ok(Array.isArray(q.verification_tiers));
        assert.ok(['instant', 'rate_card', 'custom', 'inspection_offer'].includes(q.kind));
        assert.ok(typeof q.amount_minor === 'number');
        assert.ok(q.breakdown && typeof q.breakdown === 'object');
      }

      // Journey: vendor quotes → buyer has in-app notification + queued channel fan-out drained
      const sent = (
        await admin.query(
          `select count(*)::int as n from public.buyer_update_deliveries
            where request_id = $1
              and channel in ('push', 'whatsapp', 'email')
              and status = 'sent'`,
          [created.request_id],
        )
      ).rows[0].n;
      assert.ok(sent >= 1, 'buyer received drained channel updates');
    },
  },
];
