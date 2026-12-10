import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createVendor, signedIn } from '../helpers.mjs';

export const title = '86-hub-mode-conversations-p106b';

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const call = (as, userId, sql, params = []) =>
  as(signedIn(userId), (c) => c.query(sql, params));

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
  startDate: '2030-06-01',
  summary: 'hub mode test',
});

export const setup = async ({ admin, as }) => {
  // Publish a minimal catalog so request_create can resolve the category.
  const { createAdmin } = await import('../helpers.mjs');
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p106b-${randomUUID().slice(0, 8)}`;
  await call(as, ops.userId, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(doc(slug)),
  ]);
  await call(as, ops.userId, "select public.admin_catalog_publish('p106b hub mode') as r");

  // vendor_a: dual-role user (is both buyer and vendor).
  const vendorA = await createVendor(admin, as);
  const userA = vendorA.userId;
  const vpA = vendorA.profileId;

  // buyer_b: plain buyer.
  const userB = randomUUID();
  await admin.query('INSERT INTO auth.users (id, email) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    userB,
    `${userB}@p106b.test`,
  ]);
  await admin.query(
    `INSERT INTO public.profiles (id, display_name, phone_e164)
     VALUES ($1, 'BuyerB', $2) ON CONFLICT DO NOTHING`,
    [userB, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  await svc(as, `SELECT public.ensure_plan_assignment($1::uuid, 'buyer')`, [userB]);

  // buyer_b creates a request.
  const { rows: reqRows } = await svc(
    as,
    'SELECT public.request_create($1, $2, $3, $4, $5::jsonb, $6) AS res',
    ['app', userB, null, null, JSON.stringify(basePayload(slug)), null],
  );
  const reqId = reqRows[0].res.request_id;

  // Open a buyer_vendor conversation between buyer_b and vendor_a (service_role action).
  const { rows: cvRows } = await svc(
    as,
    'SELECT public.conversation_ensure_buyer_vendor($1, $2) AS res',
    [reqId, vpA],
  );
  const cv1 = cvRows[0].res.conversation_id;

  // Insert a message from buyer so vendor_a has unread.
  await admin.query(
    `INSERT INTO public.messages (conversation_id, sender_role, body, channel)
     VALUES ($1, 'buyer', 'Hello vendor', 'app')`,
    [cv1],
  );

  return { userA, userB, vpA, reqId, cv1, slug };
};

export const tests = [
  {
    name: 'hub_list_conversations, hub_unread_total, hub_mark_read, self-conversation guard',
    async run({ admin, as, userA, userB, vpA, reqId, cv1, slug }) {
      // A: dual-role list separation — vendor_a context.
      // hub_list_conversations returns jsonb array.
      const vendorListResult = await call(
        as,
        userA,
        `SELECT public.hub_list_conversations('vendor') AS rows`,
      );
      const vendorRows = vendorListResult.rows[0].rows;
      assert.ok(Array.isArray(vendorRows) && vendorRows.length >= 1,
        'A: vendor list should return at least 1 row for vendor_a');
      assert.ok(
        vendorRows.every((r) => r.my_role === 'vendor'),
        'A: vendor list must only return rows with my_role=vendor',
      );
      assert.ok(
        vendorRows.every((r) => Object.prototype.hasOwnProperty.call(r, 'counterpart_avatar_url')),
        'A: vendor list rows must include counterpart_avatar_url',
      );

      const buyerListAResult = await call(
        as,
        userA,
        `SELECT public.hub_list_conversations('buyer') AS rows`,
      );
      const buyerRowsA = buyerListAResult.rows[0].rows;
      assert.ok(Array.isArray(buyerRowsA), 'A: buyer list must be an array');
      assert.ok(
        buyerRowsA.every((r) => r.my_role === 'buyer'),
        'A: buyer list must only return rows with my_role=buyer for user_a',
      );
      assert.strictEqual(
        buyerRowsA.length,
        0,
        'A: vendor_a has no buyer participant rows; buyer list must be empty',
      );

      // B: unread isolation.
      const vendorUnread = await call(
        as,
        userA,
        `SELECT public.hub_unread_total('vendor') AS n`,
      );
      assert.ok(
        Number(vendorUnread.rows[0].n) >= 1,
        'B: vendor unread total should be >= 1 after buyer message',
      );

      const buyerUnreadA = await call(
        as,
        userA,
        `SELECT public.hub_unread_total('buyer') AS n`,
      );
      assert.strictEqual(
        Number(buyerUnreadA.rows[0].n),
        0,
        'B: buyer unread total for vendor_a should be 0 (they are vendor here)',
      );

      // C: hub_mark_read clears vendor unread only.
      await call(as, userA, `SELECT public.hub_mark_read($1, 'vendor')`, [cv1]);

      const vendorUnreadAfter = await call(
        as,
        userA,
        `SELECT public.hub_unread_total('vendor') AS n`,
      );
      assert.strictEqual(
        Number(vendorUnreadAfter.rows[0].n),
        0,
        'C: vendor unread should be 0 after hub_mark_read',
      );

      const buyerBListResult = await call(
        as,
        userB,
        `SELECT public.hub_list_conversations('buyer') AS rows`,
      );
      const buyerBRows = buyerBListResult.rows[0].rows;
      assert.ok(
        Array.isArray(buyerBRows) && buyerBRows.length >= 1,
        'C: buyer_b should see at least 1 conversation in buyer list',
      );

      // D: self-conversation blocked — vendor_a creates their own request, then tries to match themselves.
      const { rows: sr2Rows } = await svc(
        as,
        'SELECT public.request_create($1, $2, $3, $4, $5::jsonb, $6) AS res',
        ['app', userA, null, null, JSON.stringify(basePayload(slug)), null],
      );
      const sr2 = sr2Rows[0].res.request_id;

      let selfBlocked = false;
      try {
        await call(as, userA, `SELECT public.conversation_ensure_buyer_vendor($1, $2)`, [sr2, vpA]);
      } catch (err) {
        if (/self_conversation_blocked/i.test(String(err))) {
          selfBlocked = true;
        } else {
          throw err;
        }
      }
      assert.ok(selfBlocked, 'D: self-conversation creation should raise self_conversation_blocked');
    },
  },
];
