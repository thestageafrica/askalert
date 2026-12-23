import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 84: conversation hub (conversations, relay mask, takeover, backfill, transcript parity)';

const call = (as, userId, sql, params = []) => as(signedIn(userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

const doc = (slug) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
});

const basePayload = (categorySlug) => ({
  categorySlug,
  locationSlug: 'lagos:lekki',
  typeSlug: 't1',
  items: [{ serviceSlug: 's1', quantity: 1 }],
  involvement: 'assist',
  startDate: '2030-02-01',
  summary: 'Fix leak',
});

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@p84.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P84 Buyer', $2) on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function catalogLive(as, admin) {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p84-${randomUUID().slice(0, 8)}`;
  await call(as, ops.userId, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
  await call(as, ops.userId, "select public.admin_catalog_publish('p84 hub') as r");
  return { slug, ops };
}

async function createRequest(as, buyer, slug) {
  const made = await svc(
    as,
    'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
    ['app', buyer, null, null, JSON.stringify(basePayload(slug)), null],
  );
  return made.rows[0].res.request_id;
}

export const tests = [
  {
    name: 'ensure buyer_vendor conversation is stable and participants are stored',
    async run({ admin, as }) {
      const { slug } = await catalogLive(as, admin);
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      const requestId = await createRequest(as, buyer, slug);

      const a = await call(
        as,
        buyer,
        'select public.conversation_ensure_buyer_vendor($1, $2) as r',
        [requestId, vendor.profileId],
      );
      const b = await call(
        as,
        buyer,
        'select public.conversation_ensure_buyer_vendor($1, $2) as r',
        [requestId, vendor.profileId],
      );
      assert.equal(a.rows[0].r.conversation_id, b.rows[0].r.conversation_id);

      const parts = await admin.query(
        `select role, user_id, vendor_profile_id from public.conversation_participants
         where conversation_id = $1 order by role`,
        [a.rows[0].r.conversation_id],
      );
      assert.equal(parts.rows.length, 2);
      assert.ok(parts.rows.some((row) => row.role === 'buyer' && row.user_id === buyer));
      assert.ok(parts.rows.some((row) => row.role === 'vendor' && row.vendor_profile_id === vendor.profileId));
    },
  },
  {
    name: 'relay send masks phone numbers for buyer and vendor sees the same transcript',
    async run({ admin, as }) {
      const { slug } = await catalogLive(as, admin);
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      const requestId = await createRequest(as, buyer, slug);
      const ensured = await call(
        as,
        buyer,
        'select public.conversation_ensure_buyer_vendor($1, $2) as r',
        [requestId, vendor.profileId],
      );
      const conversationId = ensured.rows[0].r.conversation_id;

      const sent = await call(
        as,
        buyer,
        'select public.conversation_send($1, $2) as r',
        [conversationId, 'Call me on 08031234567 please'],
      );
      assert.equal(sent.rows[0].r.filtered, true);
      assert.ok(String(sent.rows[0].r.body).includes('[number hidden]'));

      const buyerView = await call(
        as,
        buyer,
        'select public.conversation_get_messages($1, $2) as r',
        [conversationId, 0],
      );
      const vendorView = await call(
        as,
        vendor.userId,
        'select public.conversation_get_messages($1, $2) as r',
        [conversationId, 0],
      );
      assert.equal(buyerView.rows[0].r.length, vendorView.rows[0].r.length);
      assert.equal(buyerView.rows[0].r[0].body, vendorView.rows[0].r[0].body);
    },
  },
  {
    name: 'takeover stops bot sends and adds a team-member system line',
    async run({ admin, as }) {
      const { slug, ops } = await catalogLive(as, admin);
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved', services: { [slug]: ['s1'] } });
      const requestId = await createRequest(as, buyer, slug);
      const ensured = await call(
        as,
        buyer,
        'select public.conversation_ensure_buyer_vendor($1, $2) as r',
        [requestId, vendor.profileId],
      );
      const conversationId = ensured.rows[0].r.conversation_id;

      const botOk = await svc(
        as,
        'select public.conversation_send($1, $2, $3, $4) as r',
        [conversationId, 'Bot follow-up', 'in_app', 'bot'],
      );
      assert.equal(botOk.rows[0].r.ok, true);

      await call(as, ops.userId, 'select public.conversation_takeover($1) as r', [conversationId]);

      let botBlocked = false;
      try {
        await svc(as, 'select public.conversation_send($1, $2, $3, $4) as r', [
          conversationId,
          'Bot should not send',
          'in_app',
          'bot',
        ]);
      } catch (error) {
        botBlocked = /conversation_taken_over/.test(String(error.message));
      }
      assert.ok(botBlocked, 'bot send should fail after takeover');

      const msgs = await call(
        as,
        buyer,
        'select public.conversation_get_messages($1, $2) as r',
        [conversationId, 0],
      );
      assert.ok(
        msgs.rows[0].r.some((row) => row.sender_role === 'system' && row.body === 'A team member joined'),
      );
    },
  },
  {
    name: 'backfill from WhatsApp threads is idempotent',
    async run({ admin, as }) {
      const { slug } = await catalogLive(as, admin);
      const buyer = await newBuyer(admin);
      const requestId = await createRequest(as, buyer, slug);

      const thread = await admin.query(
        `insert into public.threads (request_id, buyer_id, channel, whatsapp_identity_id, status)
         values ($1, $2, 'whatsapp', null, 'open')
         returning id`,
        [requestId, buyer],
      );
      const threadId = thread.rows[0].id;
      await admin.query(
        `insert into public.messages (thread_id, sender_role, channel, direction, kind, body, status)
         values ($1, 'buyer', 'whatsapp', 'in', 'text', 'Old WhatsApp line', 'received')`,
        [threadId],
      );

      const first = await svc(as, 'select public.conversation_backfill_from_threads() as r');
      const second = await svc(as, 'select public.conversation_backfill_from_threads() as r');
      assert.equal(first.rows[0].r.ok, true);
      assert.equal(second.rows[0].r.ok, true);
      assert.ok(first.rows[0].r.threads_bound >= 1);
      assert.equal(first.rows[0].r.threads_bound, second.rows[0].r.threads_bound);

      const bound = await admin.query(
        `select conversation_id from public.channel_bindings where thread_id = $1`,
        [threadId],
      );
      assert.ok(bound.rows[0].conversation_id);
      const linked = await admin.query(
        `select count(*)::int as n from public.messages where thread_id = $1 and conversation_id is not null`,
        [threadId],
      );
      assert.equal(linked.rows[0].n, 1);
    },
  },
  {
    name: 'inbound routing returns ambiguity when several open requests match',
    async run({ admin, as }) {
      const { slug } = await catalogLive(as, admin);
      const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
      const idRow = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id`,
        [phone, `hash-${randomUUID()}`],
      );
      const identityId = idRow.rows[0].id;
      const wb = await admin.query(
        `insert into public.whatsapp_buyers (whatsapp_identity_id, display_name) values ($1, 'WA') returning id`,
        [identityId],
      );

      // An unlinked WhatsApp number gets one free request; this case needs two open ones.
      await admin.query("update public.app_settings set value = jsonb_set(value, '{allowance}', '2') where key = 'whatsapp.new_user_free_requests'");
      for (let i = 0; i < 2; i += 1) {
        const payload = JSON.stringify({
          ...basePayload(slug),
          startDate: `2030-03-${10 + i}`,
          summary: `Open job ${i + 1} ${randomUUID().slice(0, 6)}`,
        });
        await svc(as, 'select public.request_create($1, $2, $3, $4, $5::jsonb, $6)', [
          'whatsapp',
          null,
          wb.rows[0].id,
          identityId,
          payload,
          `p84-dup-${i}-${randomUUID()}`,
        ]);
      }

      const routed = await svc(
        as,
        'select public.conversation_route_inbound($1, $2, $3, $4) as r',
        [identityId, 'Any update?', null, '{}'],
      );
      assert.equal(routed.rows[0].r.status, 'ambiguous');
      assert.ok((routed.rows[0].r.options ?? []).length >= 2);
      assert.equal(routed.rows[0].r.prompt, 'Which request is this about?');
      await admin.query("update public.app_settings set value = jsonb_set(value, '{allowance}', '1') where key = 'whatsapp.new_user_free_requests'");
    },
  },
];