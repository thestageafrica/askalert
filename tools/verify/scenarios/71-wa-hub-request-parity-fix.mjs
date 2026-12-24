import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title =
  'WA hub parity: second ask gets own concierge, phone-matched list, in-app lead without leads_live';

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

const basePayload = (categorySlug, summary) => ({
  categorySlug,
  locationSlug: 'lagos:lekki',
  typeSlug: 't1',
  items: [{ serviceSlug: 's1', quantity: 1 }],
  involvement: 'assist',
  startDate: '2030-06-01',
  summary,
});

export const tests = [
  {
    name: 'two sequential WA captures rebind the open thread to the new concierge chat',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const slug = `p71a-${randomUUID().slice(0, 8)}`;
      await call(as, ops.userId, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug)),
      ]);
      await call(as, ops.userId, "select public.admin_catalog_publish('p71 rebind') as r");

      const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
      const idRow = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash)
         values ($1, $2) returning id`,
        [phone, `hash-${randomUUID()}`],
      );
      const identityId = idRow.rows[0].id;
      const wb = await admin.query(
        `insert into public.whatsapp_buyers (whatsapp_identity_id, display_name)
         values ($1, 'WA') returning id`,
        [identityId],
      );
      const buyerId = wb.rows[0].id;
      // A new WhatsApp number gets one free request; this test needs two.
      await admin.query(
        `insert into public.app_settings (key, value) values ('whatsapp.new_user_free_requests', '{"allowance": 2}'::jsonb)
         on conflict (key) do update set value = excluded.value`,
      );

      const first = await svc(
        as,
        'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
        [
          'whatsapp',
          null,
          buyerId,
          identityId,
          JSON.stringify(basePayload(slug, 'First ask')),
          `p71-1-${randomUUID()}`,
        ],
      );
      const request1 = first.rows[0].res.request_id;

      const thread = await admin.query(
        `insert into public.threads (request_id, channel, status, whatsapp_identity_id)
         values ($1, 'whatsapp', 'open', $2) returning id`,
        [request1, identityId],
      );
      const threadId = thread.rows[0].id;

      await svc(as, 'select public.conversation_ensure_buyer_concierge($1) as r', [request1]);
      await svc(as, 'select public.conversation_attach_thread_message($1, $2, $3) as r', [
        threadId,
        null,
        identityId,
      ]);

      const bind1 = await admin.query(
        `select conversation_id from public.channel_bindings
          where channel = 'whatsapp' and external_id = $1`,
        [threadId],
      );
      const c1 = bind1.rows[0].conversation_id;

      const msg = await admin.query(
        `insert into public.messages
           (thread_id, conversation_id, sender_role, channel, direction, kind, body, status)
         values ($1, $2, 'buyer', 'whatsapp', 'in', 'text', 'Edit', 'received')
         returning id, created_at`,
        [threadId, c1],
      );

      const second = await svc(
        as,
        'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
        [
          'whatsapp',
          null,
          buyerId,
          identityId,
          JSON.stringify({ ...basePayload(slug, 'Second ask'), startDate: '2030-06-15' }),
          `p71-2-${randomUUID()}`,
        ],
      );
      const request2 = second.rows[0].res.request_id;
      assert.notEqual(request1, request2);

      await admin.query(`update public.threads set request_id = $1 where id = $2`, [
        request2,
        threadId,
      ]);

      const ensure2 = await svc(as, 'select public.conversation_ensure_buyer_concierge($1) as r', [
        request2,
      ]);
      const c2 = ensure2.rows[0].r.conversation_id;
      assert.notEqual(c1, c2);

      const captureForSecond = await admin.query(
        `insert into public.messages
           (thread_id, sender_role, channel, direction, kind, body, status)
         values ($1, 'buyer', 'whatsapp', 'in', 'text', 'Second ask confirm tap', 'received')
         returning id`,
        [threadId],
      );

      const attached = await svc(
        as,
        'select public.conversation_attach_thread_message($1, $2, $3) as r',
        [threadId, null, identityId],
      );
      assert.equal(attached.rows[0].r.ok, true);
      assert.equal(attached.rows[0].r.conversation_id, c2);

      const bind2 = await admin.query(
        `select conversation_id from public.channel_bindings
          where channel = 'whatsapp' and external_id = $1`,
        [threadId],
      );
      assert.equal(bind2.rows[0].conversation_id, c2);

      const firstAskLine = await admin.query(`select conversation_id from public.messages where id = $1`, [
        msg.rows[0].id,
      ]);
      assert.equal(firstAskLine.rows[0].conversation_id, c1);

      const secondAskLine = await admin.query(`select conversation_id from public.messages where id = $1`, [
        captureForSecond.rows[0].id,
      ]);
      assert.equal(secondAskLine.rows[0].conversation_id, c2);
      await admin.query("update public.app_settings set value = '{\"allowance\": 1}'::jsonb where key = 'whatsapp.new_user_free_requests'");
    },
  },
  {
    name: 'buyer_list_requests includes phone-matched WA ask without wi.user_id',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const slug = `p71b-${randomUUID().slice(0, 8)}`;
      await call(as, ops.userId, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug)),
      ]);
      await call(as, ops.userId, "select public.admin_catalog_publish('p71 phone') as r");

      const buyer = randomUUID();
      const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p71.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name, phone_e164) values ($1, 'Phone', $2)
         on conflict (id) do update set phone_e164 = excluded.phone_e164`,
        [buyer, phone],
      );

      const idRow = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id)
         values ($1, $2, null) returning id`,
        [phone, `hash-${randomUUID()}`],
      );
      const identityId = idRow.rows[0].id;
      const wb = await admin.query(
        `insert into public.whatsapp_buyers (whatsapp_identity_id, display_name)
         values ($1, 'WA') returning id`,
        [identityId],
      );

      const created = await svc(
        as,
        'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
        [
          'whatsapp',
          null,
          wb.rows[0].id,
          identityId,
          JSON.stringify(basePayload(slug, 'Phone match ask')),
          `p71-phone-${randomUUID()}`,
        ],
      );
      const requestId = created.rows[0].res.request_id;

      // A phone typed on a profile is not proof: the request shows only once the number is verified (migration 193).
      const before = await call(as, buyer, 'select public.buyer_list_requests() as items');
      assert.ok(!before.rows[0].items.some((row) => row.id === requestId));
      await admin.query('insert into public.verified_phones (user_id, phone_e164) values ($1, $2)', [buyer, phone]);

      const listed = await call(as, buyer, 'select public.buyer_list_requests() as items');
      assert.ok(listed.rows[0].items.some((row) => row.id === requestId));

      const detail = await call(as, buyer, 'select public.buyer_get_request($1) as row', [
        requestId,
      ]);
      assert.equal(detail.rows[0].row.id, requestId);
    },
  },
  {
    name: 'in-app vendor lead is created even when requests.leads_live is false',
    async run({ admin, as }) {
      await admin.query(
        `insert into public.app_settings (key, value)
         values ('requests.leads_live', '{"enabled": false}'::jsonb)
         on conflict (key) do update set value = excluded.value`,
      );

      const ops = await createAdmin(admin, 'admin_operations');
      const slug = `p71c-${randomUUID().slice(0, 8)}`;
      await call(as, ops.userId, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug)),
      ]);
      await call(as, ops.userId, "select public.admin_catalog_publish('p71 lead') as r");

      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p71c.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'Lead buyer')
         on conflict (id) do nothing`,
        [buyer],
      );

      const vendor = await createVendor(admin, as, {
        status: 'approved',
        services: { [slug]: ['s1'] },
      });
      await admin.query(
        `update public.vendor_profiles
            set category_slugs = array[$1]::text[],
                area_slugs = array['lekki']::text[]
          where id = $2`,
        [slug, vendor.profileId],
      );

      const created = await svc(
        as,
        'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
        ['app', buyer, null, null, JSON.stringify(basePayload(slug, 'Need help')), null],
      );
      const requestId = created.rows[0].res.request_id;

      const leads = await admin.query(
        `select id, status from public.vendor_leads
          where request_id = $1 and vendor_profile_id = $2`,
        [requestId, vendor.profileId],
      );
      assert.ok(leads.rows.length >= 1, 'in-app lead must exist while WhatsApp live is off');
      assert.equal(leads.rows[0].status, 'sent');
    },
  },
];
