import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

export const title = '87-buyer-request-detail-p108b';

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const call = (as, userId, sql, params = []) =>
  as(signedIn(userId), (c) => c.query(sql, params));

const doc = (slug) => ({
  category_slug: slug,
  category_name: `Cat ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 'type-a', name: 'Type A' }],
  services: [
    { slug: 'cleaning', name: 'Deep Cleaning', type_slugs: ['type-a'] },
    { slug: 'laundry',  name: 'Laundry',       type_slugs: ['type-a'] },
  ],
});

export const setup = async ({ admin, as }) => {
  const { createAdmin } = await import('../helpers.mjs');
  const ops = await createAdmin(admin, 'admin_operations');

  const catSlug = `p108b-${randomUUID().slice(0, 8)}`;
  await call(as, ops.userId, 'SELECT public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(doc(catSlug)),
  ]);
  await call(as, ops.userId, "SELECT public.admin_catalog_publish('p108b detail') AS r");

  // buyer user
  const buyerId = randomUUID();
  await admin.query('INSERT INTO auth.users (id, email) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    buyerId,
    `${buyerId}@p108b.test`,
  ]);
  await admin.query(
    `INSERT INTO public.profiles (id, display_name, phone_e164)
     VALUES ($1, 'BuyerP108b', $2) ON CONFLICT DO NOTHING`,
    [buyerId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  await svc(as, `SELECT public.ensure_plan_assignment($1::uuid, 'buyer')`, [buyerId]);

  // create request with two items (request_create positional params)
  const payload = {
    categorySlug: catSlug,
    locationSlug: 'vi',
    typeSlug: 'type-a',
    items: [
      { serviceSlug: 'cleaning', quantity: 2 },
      { serviceSlug: 'laundry',  quantity: 1 },
    ],
    involvement: 'assist',
    startDate: '2030-07-01',
    budgetMaxMinor: 50000,
    currency: 'NGN',
    summary: 'p108b detail test',
  };
  const { rows: reqRows } = await svc(
    as,
    'SELECT public.request_create($1, $2, $3, $4, $5::jsonb, $6) AS res',
    ['app', buyerId, null, null, JSON.stringify(payload), null],
  );
  const requestId = reqRows[0].res.request_id;

  return { buyerId, requestId, catSlug };
};

export const tests = [
  {
    name: 'A — returns both services with catalog names',
    async run(ctx) {
      const { as, buyerId, requestId } = ctx;
      const { rows } = await call(
        as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d',
        [requestId],
      );
      const d = rows[0].d;
      assert.ok(d, 'RPC returned null');
      assert.strictEqual(d.id, requestId, 'id mismatch');
      assert.ok(Array.isArray(d.services), 'services should be array');
      assert.strictEqual(d.services.length, 2, 'expected 2 services');

      const cleaning = d.services.find((s) => s.slug === 'cleaning');
      assert.ok(cleaning, 'cleaning service not found');
      assert.strictEqual(cleaning.name, 'Deep Cleaning', 'name should come from catalog');
      assert.strictEqual(cleaning.quantity, 2, 'quantity mismatch');

      const laundry = d.services.find((s) => s.slug === 'laundry');
      assert.ok(laundry, 'laundry service not found');
      assert.strictEqual(laundry.name, 'Laundry', 'laundry name mismatch');
    },
  },
  {
    name: 'B — returns location area name',
    async run(ctx) {
      const { as, buyerId, requestId } = ctx;
      const { rows } = await call(
        as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d',
        [requestId],
      );
      const d = rows[0].d;
      assert.ok(d.location, 'location missing');
      assert.strictEqual(d.location.area_slug, 'vi', 'area_slug mismatch');
      assert.ok(typeof d.location.area_name === 'string' && d.location.area_name.length > 0, 'area_name empty');
    },
  },
  {
    name: 'C — returns category name from categories table',
    async run(ctx) {
      const { as, buyerId, requestId, catSlug } = ctx;
      const { rows } = await call(
        as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d',
        [requestId],
      );
      const d = rows[0].d;
      assert.ok(d.category, 'category missing');
      assert.strictEqual(d.category.slug, catSlug, 'category slug mismatch');
      assert.ok(typeof d.category.name === 'string' && d.category.name.length > 0, 'category name empty');
    },
  },
  {
    name: 'D — budget and start_date are present',
    async run(ctx) {
      const { as, buyerId, requestId } = ctx;
      const { rows } = await call(
        as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d',
        [requestId],
      );
      const d = rows[0].d;
      assert.strictEqual(d.budget_max_minor, 50000, 'budget_max_minor mismatch');
      assert.ok(d.start_date, 'start_date missing');
    },
  },
  {
    name: 'E — single-service request returns 1-element services array',
    async run(ctx) {
      const { as, buyerId, catSlug } = ctx;
      const { rows: r2 } = await svc(
        as,
        'SELECT public.request_create($1, $2, $3, $4, $5::jsonb, $6) AS res',
        ['app', buyerId, null, null, JSON.stringify({
          categorySlug: catSlug,
          locationSlug: 'vi',
          typeSlug: 'type-a',
          items: [{ serviceSlug: 'laundry', quantity: 1 }],
          involvement: 'assist',
          startDate: '2030-08-01',
          currency: 'NGN',
          summary: 'single service test',
        }), null],
      );
      const rid2 = r2[0].res.request_id;
      const { rows } = await call(
        as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d',
        [rid2],
      );
      const d = rows[0].d;
      assert.ok(Array.isArray(d.services), 'services should be array');
      assert.strictEqual(d.services.length, 1, 'expected exactly 1 service');
      assert.strictEqual(d.services[0].name, 'Laundry', 'name should come from catalog');
    },
  },
  {
    name: 'F — wrong owner gets not_found',
    async run(ctx) {
      const { admin, as, requestId } = ctx;
      const otherId = randomUUID();
      await admin.query(
        'INSERT INTO auth.users (id, email) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [otherId, `${otherId}@p108b-other.test`],
      );
      await admin.query(
        `INSERT INTO public.profiles (id, display_name, phone_e164)
         VALUES ($1, 'OtherUser', $2) ON CONFLICT DO NOTHING`,
        [otherId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
      );
      let threw = false;
      try {
        await call(as, otherId, 'SELECT public.buyer_get_request_detail($1::uuid) AS d', [requestId]);
      } catch {
        threw = true;
      }
      assert.ok(threw, 'expected error for wrong owner');
    },
  },
];
