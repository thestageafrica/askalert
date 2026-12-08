import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

export const title = '89-wa-request-items-p108f';

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const call = (as, userId, sql, params = []) =>
  as(signedIn(userId), (c) => c.query(sql, params));

const doc = (slug) => ({
  category_slug: slug,
  category_name: `HomeCare ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 'house', name: 'House' }],
  services: [
    { slug: 'laundry',  name: 'Laundry',      type_slugs: ['house'] },
    { slug: 'cleaning', name: 'Deep Cleaning', type_slugs: ['house'] },
  ],
});

export const setup = async ({ admin, as }) => {
  const { createAdmin } = await import('../helpers.mjs');
  const ops = await createAdmin(admin, 'admin_operations');

  const catSlug = `p108f-${randomUUID().slice(0, 8)}`;
  await call(as, ops.userId, 'SELECT public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(doc(catSlug)),
  ]);
  await call(as, ops.userId, "SELECT public.admin_catalog_publish('p108f test') AS r");

  // buyer user
  const buyerId = randomUUID();
  await admin.query('INSERT INTO auth.users (id, email) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    buyerId, `${buyerId}@p108f.test`,
  ]);
  await admin.query(
    `INSERT INTO public.profiles (id, display_name, phone_e164)
     VALUES ($1, 'BuyerP108f', $2) ON CONFLICT DO NOTHING`,
    [buyerId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  await svc(as, `SELECT public.ensure_plan_assignment($1::uuid, 'buyer')`, [buyerId]);

  // Request A: created via request_create (uses create_request_items internally).
  const payloadA = {
    categorySlug: catSlug,
    locationSlug: 'vi',
    typeSlug: 'house',
    items: [{ serviceSlug: 'laundry', quantity: 5 }],
    involvement: 'assist',
    startDate: '2030-07-01',
    currency: 'NGN',
    summary: 'p108f request_create test',
  };
  const { rows: rA } = await svc(
    as,
    'SELECT public.request_create($1, $2, $3, $4, $5::jsonb, $6) AS res',
    ['app', buyerId, null, null, JSON.stringify(payloadA), null],
  );
  const requestIdA = rA[0].res.request_id;

  // Request B: pre-p81-style WhatsApp request — no request_items, only need_payload.items.
  // The p108f fallback in buyer_get_request_detail must resolve service from need_payload.
  const needPayloadB = {
    items: [{ serviceSlug: 'laundry', quantity: 2 }],
    typeSlug: 'house',
    startDate: '2030-08-01',
  };
  const { rows: rB } = await admin.query(
    `INSERT INTO public.requests
       (buyer_user_id, request_source, request_ref, category_slug, area_slug,
        need_payload, currency, status, lifecycle)
     VALUES
       ($1, 'whatsapp', $2, $3, 'vi',
        $4::jsonb, 'NGN', 'active', 'MATCHING')
     RETURNING id`,
    [buyerId, `WA-${randomUUID().slice(0,8).toUpperCase()}`, catSlug, JSON.stringify(needPayloadB)],
  );
  const requestIdB = rB[0].id;

  // Request C: created via request_create_stub (needs_clarification, no items).
  const waIdentityId = randomUUID();
  const waBuyerId = randomUUID();
  await admin.query(
    `INSERT INTO public.whatsapp_identities (id, phone_e164, phone_hash)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [waIdentityId, `+2349${Math.floor(10000000 + Math.random() * 89999999)}`, randomUUID()],
  );
  await admin.query(
    `INSERT INTO public.whatsapp_buyers (id, whatsapp_identity_id, display_name)
     VALUES ($1, $2, 'StubBuyer') ON CONFLICT DO NOTHING`,
    [waBuyerId, waIdentityId],
  );
  const { rows: rC } = await svc(
    as,
    'SELECT public.request_create_stub($1, $2, $3, $4, $5, $6, $7) AS res',
    ['whatsapp', buyerId, waBuyerId, waIdentityId, catSlug, 'vi', null],
  );
  const requestIdC = rC[0].res.request_id;

  return { buyerId, requestIdA, requestIdB, requestIdC, catSlug };
};

export const tests = [
  {
    name: 'A — request_create: request_items row created by create_request_items',
    async run(ctx) {
      const { as, requestIdA } = ctx;
      const { rows } = await svc(
        as,
        'SELECT count(*) AS n FROM public.request_items WHERE request_id = $1',
        [requestIdA],
      );
      assert.strictEqual(Number(rows[0].n), 1, 'expected 1 request_items row from request_create');
    },
  },
  {
    name: 'B — need_payload fallback: buyer_get_request_detail resolves service from need_payload when request_items empty',
    async run(ctx) {
      const { as, buyerId, requestIdB, catSlug } = ctx;
      // Confirm no request_items for B
      const { rows: items } = await svc(
        as,
        'SELECT count(*) AS n FROM public.request_items WHERE request_id = $1',
        [requestIdB],
      );
      assert.strictEqual(Number(items[0].n), 0, 'request B must have no request_items (pre-p81 sim)');

      const { rows } = await call(as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d', [requestIdB]);
      const d = rows[0].d;
      assert.ok(d, 'RPC returned null');
      assert.strictEqual(d.services.length, 1, `expected 1 service from need_payload fallback, got ${d.services?.length}`);
      assert.strictEqual(d.services[0].slug, 'laundry', 'slug from need_payload');
      assert.strictEqual(d.services[0].name, 'Laundry', 'catalog name resolved');
      assert.strictEqual(d.services[0].quantity, 2, 'quantity from need_payload');
      assert.ok(d.title.startsWith('Laundry'), `title should start with Laundry, got: ${d.title}`);
    },
  },
  {
    name: 'C — request_create_stub: status is needs_clarification, no request_items',
    async run(ctx) {
      const { as, requestIdC } = ctx;
      const { rows } = await svc(
        as,
        'SELECT status FROM public.requests WHERE id = $1',
        [requestIdC],
      );
      assert.strictEqual(rows[0]?.status, 'needs_clarification', 'stub request must be needs_clarification');

      const { rows: items } = await svc(
        as,
        'SELECT count(*) AS n FROM public.request_items WHERE request_id = $1',
        [requestIdC],
      );
      assert.strictEqual(Number(items[0].n), 0, 'stub request must have no request_items');
    },
  },
  {
    name: 'D — create_request_items: inserts items for an existing request',
    async run(ctx) {
      const { as, requestIdC } = ctx;
      const items = JSON.stringify([{ serviceSlug: 'laundry', quantity: 3 }]);
      const { rows } = await svc(
        as,
        'SELECT public.create_request_items($1::uuid, $2::jsonb) AS n',
        [requestIdC, items],
      );
      assert.strictEqual(Number(rows[0].n), 1, 'create_request_items should insert 1 row');

      const { rows: ri } = await svc(
        as,
        'SELECT service_slug, quantity FROM public.request_items WHERE request_id = $1',
        [requestIdC],
      );
      assert.strictEqual(ri.length, 1, 'one request_items row');
      assert.strictEqual(ri[0].service_slug, 'laundry', 'slug matches');
      assert.strictEqual(ri[0].quantity, 3, 'quantity matches');
    },
  },
  {
    name: 'E — guard: request_items_check returns itemless active request',
    async run(ctx) {
      const { as, requestIdB } = ctx;
      const { rows } = await svc(
        as,
        'SELECT request_id FROM public.request_items_check() WHERE request_id = $1',
        [requestIdB],
      );
      assert.strictEqual(rows.length, 1, 'guard should flag itemless active request B');
    },
  },
  {
    name: 'F — guard: needs_clarification stub is NOT flagged by guard',
    async run(ctx) {
      const { as, requestIdC } = ctx;
      // First remove the item we inserted in test D so it has no items again
      await svc(as, 'DELETE FROM public.request_items WHERE request_id = $1', [requestIdC]);
      const { rows } = await svc(
        as,
        'SELECT request_id FROM public.request_items_check() WHERE request_id = $1',
        [requestIdC],
      );
      assert.strictEqual(rows.length, 0, 'needs_clarification request must NOT be flagged by guard');
    },
  },
];
