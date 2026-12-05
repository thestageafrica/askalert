import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';

export const title = 'Prompt 84 fix: WA-linked buyer list, attach thread messages, participant link';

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
  startDate: '2030-04-01',
  summary: 'Laundry pickup',
});

export const tests = [
  {
    name: 'buyer_list_requests includes asks owned only via linked WhatsApp identity',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const slug = `p84f-${randomUUID().slice(0, 8)}`;
      await call(as, ops.userId, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug)),
      ]);
      await call(as, ops.userId, "select public.admin_catalog_publish('p84 fix') as r");

      const buyer = randomUUID();
      const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p84f.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name, phone_e164) values ($1, 'Linked', $2)
         on conflict (id) do nothing`,
        [buyer, phone],
      );

      const idRow = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id)
         values ($1, $2, $3) returning id`,
        [phone, `hash-${randomUUID()}`, buyer],
      );
      const identityId = idRow.rows[0].id;
      const wb = await admin.query(
        `insert into public.whatsapp_buyers (whatsapp_identity_id, display_name)
         values ($1, 'WA buyer') returning id`,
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
          JSON.stringify(basePayload(slug)),
          `p84f-${randomUUID()}`,
        ],
      );
      const requestId = created.rows[0].res.request_id;
      assert.ok(requestId);

      const listed = await call(as, buyer, 'select public.buyer_list_requests() as items');
      const items = listed.rows[0].items;
      assert.ok(Array.isArray(items));
      assert.ok(
        items.some((row) => row.id === requestId),
        'linked WhatsApp ask must appear for signed-in buyer',
      );
    },
  },
  {
    name: 'conversation_attach_thread_message binds thread and links messages; ensure allows null auth',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const slug = `p84a-${randomUUID().slice(0, 8)}`;
      await call(as, ops.userId, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug)),
      ]);
      await call(as, ops.userId, "select public.admin_catalog_publish('p84 attach') as r");

      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p84a.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'Attach buyer')
         on conflict (id) do nothing`,
        [buyer],
      );

      const created = await svc(
        as,
        'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
        ['app', buyer, null, null, JSON.stringify(basePayload(slug)), null],
      );
      const requestId = created.rows[0].res.request_id;

      const thread = await admin.query(
        `insert into public.threads (request_id, buyer_id, channel, status)
         values ($1, $2, 'whatsapp', 'open') returning id`,
        [requestId, buyer],
      );
      const threadId = thread.rows[0].id;
      const msg = await admin.query(
        `insert into public.messages (thread_id, sender_role, channel, direction, kind, body, status)
         values ($1, 'buyer', 'whatsapp', 'in', 'text', 'Need laundry tomorrow', 'received')
         returning id`,
        [threadId],
      );

      // Null-auth ensure (Management API style) must not raise forbidden.
      const ensured = await admin.query(
        'select public.conversation_ensure_buyer_concierge($1) as r',
        [requestId],
      );
      assert.equal(ensured.rows[0].r.ok, true);

      const attached = await svc(
        as,
        'select public.conversation_attach_thread_message($1, $2, $3) as r',
        [threadId, msg.rows[0].id, null],
      );
      assert.equal(attached.rows[0].r.ok, true);
      assert.ok(attached.rows[0].r.conversation_id);

      const linked = await admin.query(
        `select conversation_id from public.messages where id = $1`,
        [msg.rows[0].id],
      );
      assert.equal(linked.rows[0].conversation_id, attached.rows[0].r.conversation_id);

      const list = await call(as, buyer, 'select public.conversation_list_for_me() as rows');
      const rows = list.rows[0].rows;
      assert.ok(Array.isArray(rows));
      assert.ok(rows.some((row) => row.id === attached.rows[0].r.conversation_id));
      assert.ok(rows.some((row) => row.last_body === 'Need laundry tomorrow'));
    },
  },
];
