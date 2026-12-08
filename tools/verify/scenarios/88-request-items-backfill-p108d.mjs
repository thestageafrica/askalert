import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

export const title = '88-request-items-backfill-p108d';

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

  const catSlug = `p108d-${randomUUID().slice(0, 8)}`;
  await call(as, ops.userId, 'SELECT public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(doc(catSlug)),
  ]);
  await call(as, ops.userId, "SELECT public.admin_catalog_publish('p108d backfill') AS r");

  // buyer user
  const buyerId = randomUUID();
  await admin.query('INSERT INTO auth.users (id, email) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    buyerId, `${buyerId}@p108d.test`,
  ]);
  await admin.query(
    `INSERT INTO public.profiles (id, display_name, phone_e164)
     VALUES ($1, 'BuyerP108d', $2) ON CONFLICT DO NOTHING`,
    [buyerId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  await svc(as, `SELECT public.ensure_plan_assignment($1::uuid, 'buyer')`, [buyerId]);

  // Request A: created via request_create (writes request_items automatically).
  // Two services, qty > 1 on first.
  const payloadA = {
    categorySlug: catSlug,
    locationSlug: 'vi',
    typeSlug: 'house',
    items: [
      { serviceSlug: 'laundry',  quantity: 30 },
      { serviceSlug: 'cleaning', quantity: 1  },
    ],
    involvement: 'assist',
    startDate: '2030-07-01',
    budgetMaxMinor: 60000,
    currency: 'NGN',
    summary: 'p108d two-service test',
  };
  const { rows: rA } = await svc(
    as,
    'SELECT public.request_create($1, $2, $3, $4, $5::jsonb, $6) AS res',
    ['app', buyerId, null, null, JSON.stringify(payloadA), null],
  );
  const requestIdA = rA[0].res.request_id;

  // Request B: simulates a pre-p81 WhatsApp request — inserted directly with need_payload.items
  // but NO request_items rows. We then back-fill manually to test the same SQL the migration uses.
  const needPayloadB = {
    typeSlug: 'house',
    items: [{ serviceSlug: 'laundry', quantity: 1 }],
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

  // Backfill request_items for request B using the same logic as the DO block migration.
  await admin.query(
    `INSERT INTO public.request_items (request_id, service_slug, quantity, attributes, sort_order)
     SELECT $1,
            e.value->>'serviceSlug',
            GREATEST(1, COALESCE((e.value->>'quantity')::integer, 1)),
            COALESCE(e.value->'attributes', '{}'::jsonb),
            (e.ord - 1)::integer
     FROM jsonb_array_elements(
       CASE
         WHEN jsonb_typeof($2::jsonb->'structured'->'items') = 'array'
           THEN $2::jsonb->'structured'->'items'
         WHEN jsonb_typeof($2::jsonb->'items') = 'array'
           THEN $2::jsonb->'items'
         ELSE '[]'::jsonb
       END
     ) WITH ORDINALITY AS e(value, ord)
     WHERE e.value->>'serviceSlug' IS NOT NULL
     ON CONFLICT DO NOTHING`,
    [requestIdB, JSON.stringify(needPayloadB)],
  );

  return { buyerId, requestIdA, requestIdB, catSlug };
};

export const tests = [
  {
    name: 'A — two-service request: title is "Laundry, 30 items and 1 more"',
    async run(ctx) {
      const { as, buyerId, requestIdA } = ctx;
      const { rows } = await call(as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d', [requestIdA]);
      const d = rows[0].d;
      assert.ok(d, 'RPC returned null');
      assert.strictEqual(d.services.length, 2, 'expected 2 services');
      // First service is laundry qty=30 → "Laundry, 30 items"; second is cleaning qty=1
      // With 2 services total: title = "Laundry, 30 items and 1 more"
      assert.ok(d.title.startsWith('Laundry'), `title should start with Laundry, got: ${d.title}`);
      assert.ok(d.title.includes('and 1 more'), `title should include "and 1 more", got: ${d.title}`);
    },
  },
  {
    name: 'B — single-service qty=30: title is "Laundry, 30 items"',
    async run(ctx) {
      const { as, buyerId, catSlug } = ctx;
      const { rows: r } = await svc(
        as,
        'SELECT public.request_create($1, $2, $3, $4, $5::jsonb, $6) AS res',
        ['app', buyerId, null, null, JSON.stringify({
          categorySlug: catSlug,
          locationSlug: 'vi',
          typeSlug: 'house',
          items: [{ serviceSlug: 'laundry', quantity: 30 }],
          involvement: 'assist',
          startDate: '2030-09-01',
          currency: 'NGN',
          summary: 'single high qty',
        }), null],
      );
      const rid = r[0].res.request_id;
      const { rows } = await call(as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d', [rid]);
      const d = rows[0].d;
      assert.ok(d.title.includes('30'), `title should include quantity 30, got: ${d.title}`);
      assert.ok(!d.title.includes('more'), `single-service title should not include "more", got: ${d.title}`);
    },
  },
  {
    name: 'C — type field returns catalog display name',
    async run(ctx) {
      const { as, buyerId, requestIdA } = ctx;
      const { rows } = await call(as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d', [requestIdA]);
      const d = rows[0].d;
      assert.ok(d.type, 'type field missing');
      assert.strictEqual(d.type.slug, 'house', 'type slug mismatch');
      assert.strictEqual(d.type.name, 'House', 'type name should come from catalog');
    },
  },
  {
    name: 'D — backfilled request: service resolved from need_payload via request_items',
    async run(ctx) {
      const { as, buyerId, requestIdB } = ctx;
      const { rows } = await call(as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d', [requestIdB]);
      const d = rows[0].d;
      assert.ok(Array.isArray(d.services) && d.services.length === 1,
        `expected 1 service from backfilled row, got ${d.services?.length}`);
      assert.strictEqual(d.services[0].slug, 'laundry', 'slug mismatch');
      assert.strictEqual(d.services[0].name, 'Laundry', 'name should resolve from catalog');
    },
  },
  {
    name: 'E — no request_items and empty need_payload: title is "Service not specified"',
    async run(ctx) {
      const { admin, as, buyerId, catSlug } = ctx;
      const { rows: rE } = await admin.query(
        `INSERT INTO public.requests
           (buyer_user_id, request_source, request_ref, category_slug, area_slug,
            need_payload, currency, status, lifecycle)
         VALUES
           ($1, 'whatsapp', $2, $3, 'vi', '{"typeSlug":"house"}'::jsonb, 'NGN', 'active', 'MATCHING')
         RETURNING id`,
        [buyerId, `WA-${randomUUID().slice(0,8).toUpperCase()}`, catSlug],
      );
      const ridE = rE[0].id;
      const { rows } = await call(as, buyerId,
        'SELECT public.buyer_get_request_detail($1::uuid) AS d', [ridE]);
      const d = rows[0].d;
      assert.strictEqual(d.services.length, 0, 'expected empty services array');
      assert.strictEqual(d.title, 'Service not specified', `title fallback wrong: ${d.title}`);
    },
  },
];
