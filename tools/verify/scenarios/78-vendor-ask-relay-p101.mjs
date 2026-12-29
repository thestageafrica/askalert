import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 101: vendor Ask relay, masking, metering, ambiguity, notify';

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
    `${userId}@p101.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P101 Buyer', $2)
     on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function seedRequest(admin, as, buyerUserId) {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p101-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(catalogDoc(slug)),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p101 ask') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyerUserId }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title: 'Ask relay laundry',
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
  const leadRef = `lead:p101:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"Ask relay"}'::jsonb,
             timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: 'static: Ask UI, vendor chat routes, WA ask helpers, no double client meter on hub',
    async run() {
      const panel = readFileSync(
        join(repoRoot, 'apps/web/src/components/vendor/lead-detail-panel.tsx'),
        'utf8',
      );
      const inbox = readFileSync(
        join(repoRoot, 'apps/web/src/components/vendor/vendor-chat-inbox.tsx'),
        'utf8',
      );
      const chatView = readFileSync(
        join(repoRoot, 'apps/web/src/components/app/chat-view.tsx'),
        'utf8',
      );
      const inbound = readFileSync(
        join(repoRoot, 'packages/whatsapp-inbound/src/process-job.ts'),
        'utf8',
      );
      const askRelay = readFileSync(
        join(repoRoot, 'packages/channels/src/whatsapp/ask-relay.ts'),
        'utf8',
      );
      const migration = readFileSync(
        join(repoRoot, 'supabase/migrations/20260392000001_vendor_ask_relay_p101.sql'),
        'utf8',
      );
      assert.match(panel, /vendorAskQuestion/);
      assert.doesNotMatch(panel, /Full Ask relay ships in Prompt 101/);
      assert.match(inbox, /Vendor desk/);
      // The inbox shows the shared vendor list; which chats belong in it is decided in the database.
      assert.match(inbox, /useConversations\('vendor'\)/);
      // The server counts chat messages; the screen must not count them a second time.
      assert.doesNotMatch(chatView, /consumeEntitlement|consume\(/);
      assert.match(inbound, /leadAsk|parseLeadAskButtonReply/);
      assert.match(inbound, /buildVendorAskTypePrompt|Type your question/);
      assert.match(askRelay, /decideAskRelayDelivery/);
      assert.match(migration, /vendor_ask_question/);
      assert.match(migration, /conversation_notify_relay/);
      assert.match(migration, /conversation_route_vendor_inbound/);
    },
  },
  {
    name: 'the vendor list holds buyer chats only, not the desk or support chats',
    async run({ admin }) {
      const src = (await admin.query("select prosrc from pg_proc where oid = 'public.hub_list_conversations(text)'::regprocedure")).rows[0].prosrc;
      assert.match(src, /when 'vendor' then\s+c\.kind = 'buyer_vendor'\s+and exists/);
    },
  },
  {
    name: 'vendor ask → buyer reply round trip; mask; notify; metering both plans',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);
      const requestId = created.request_id ?? created.id;
      assert.ok(requestId);

      // Ensure mission + lead for status flip.
      const missionId = created.mission_id ?? null;
      if (missionId) {
        await seedLead(admin, {
          missionId,
          requestId,
          vendorProfileId: vendor.profileId,
        });
      }

      const asked = await call(
        as,
        vendor.userId,
        'select public.vendor_ask_question($1, $2, $3) as r',
        [requestId, vendor.profileId, 'Can you do Saturday morning? Call 08031234567'],
      );
      const askResult = asked.rows[0].r;
      assert.equal(askResult.ok, true);
      assert.ok(askResult.conversation_id);
      assert.equal(askResult.send.filtered, true);
      assert.match(String(askResult.send.body), /hidden|\[number/i);

      const buyerMsgs = await call(
        as,
        buyer,
        'select public.conversation_get_messages($1, $2) as r',
        [askResult.conversation_id, 0],
      );
      assert.ok(buyerMsgs.rows[0].r.length >= 1);

      const notifs = await admin.query(
        `select title, body from public.notifications
          where user_id = $1 and event_type = 'chat_message'
          order by created_at desc limit 1`,
        [buyer],
      );
      assert.ok(notifs.rows.length >= 1);

      const reply = await call(
        as,
        buyer,
        'select public.conversation_send($1, $2) as r',
        [askResult.conversation_id, 'Yes, Saturday works.'],
      );
      assert.equal(reply.rows[0].r.ok, true);

      const vendorMsgs = await call(
        as,
        vendor.userId,
        'select public.conversation_get_messages($1, $2) as r',
        [askResult.conversation_id, 0],
      );
      assert.ok(
        vendorMsgs.rows[0].r.some((row) => String(row.body).includes('Saturday works')),
      );

      const list = await call(as, vendor.userId, 'select public.conversation_list_for_me() as r');
      const rows = list.rows[0].r;
      assert.ok(Array.isArray(rows));
      assert.ok(rows.some((row) => row.id === askResult.conversation_id));

      // Metering: vendor relay_message / buyer relay_message both recorded.
      const vendorUsage = await admin.query(
        `select public.usage_count_for_meter($1, 'vendor', 'chat_message') as n`,
        [vendor.userId],
      );
      const buyerUsage = await admin.query(
        `select public.usage_count_for_meter($1, 'buyer', 'relay_message') as n`,
        [buyer],
      );
      assert.ok(Number(vendorUsage.rows[0].n) >= 1);
      assert.ok(Number(buyerUsage.rows[0].n) >= 1);
    },
  },
  {
    name: 'vendor inbound ambiguity returns Which lead buttons; abuse report works',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const a = await seedRequest(admin, as, buyer);
      const b = await seedRequest(admin, as, buyer);
      const requestA = a.request_id ?? a.id;
      const requestB = b.request_id ?? b.id;

      // Two open leads for the same vendor (identity optional).
      await admin.query(
        `insert into public.vendor_leads
          (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
         values
          (null, $1, $2, null, $3, 'sent', '{"summary":"Lead A"}'::jsonb, timezone('utc', now()) + interval '1 day'),
          (null, $4, $2, null, $5, 'sent', '{"summary":"Lead B"}'::jsonb, timezone('utc', now()) + interval '1 day')`,
        [
          requestA,
          vendor.profileId,
          `lead:p101a:${randomUUID().slice(0, 6)}`,
          requestB,
          `lead:p101b:${randomUUID().slice(0, 6)}`,
        ],
      );

      const identityId = randomUUID();
      await admin.query(
        `insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, last_inbound_at)
         values ($1, $2, $3, $4, timezone('utc', now()))
         on conflict do nothing`,
        [identityId, `+23480${Math.floor(10000000 + Math.random() * 89999999)}`, `hash-${identityId}`, vendor.userId],
      );

      const routed = await svc(
        as,
        'select public.conversation_route_vendor_inbound($1, $2, $3::jsonb) as r',
        [identityId, 'Is the budget firm?', '{}'],
      );
      assert.equal(routed.rows[0].r.status, 'ambiguous');
      assert.match(String(routed.rows[0].r.prompt), /Which lead/i);
      assert.ok(Array.isArray(routed.rows[0].r.options));
      assert.ok(routed.rows[0].r.options.length >= 2);

      const ensured = await call(
        as,
        vendor.userId,
        'select public.conversation_ensure_buyer_vendor($1, $2) as r',
        [requestA, vendor.profileId],
      );
      const conversationId = ensured.rows[0].r.conversation_id;
      const reported = await call(
        as,
        vendor.userId,
        'select public.conversation_report_abuse($1, $2) as r',
        [conversationId, 'Suspicious contact request'],
      );
      assert.equal(reported.rows[0].r.ok, true);
    },
  },
];
