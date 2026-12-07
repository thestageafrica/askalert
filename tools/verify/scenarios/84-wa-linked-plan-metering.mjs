import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';

export const title = 'WA linked identity meters buyer Free plan (null p_buyer_user_id)';

const call = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

const doc = (slug) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
});

const payload = (slug, title, day) => ({
  categorySlug: slug,
  locationSlug: 'lagos:lekki',
  typeSlug: 't1',
  items: [{ serviceSlug: 's1', quantity: 1 }],
  involvement: 'assist',
  // Distinct dates avoid request_create dedupe collapsing asks into one.
  startDate: `2030-01-${String(day).padStart(2, '0')}`,
  title,
  summary: 'Linked WA plan metering',
});

export const tests = [
  {
    name: 'linked WA create with null buyer id still consumes plan usage and blocks at 2',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const slug = `p84-meter-${randomUUID().slice(0, 6)}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug)),
      ]);
      await call(as, ops, "select public.admin_catalog_publish('p84 meter') as r");

      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p84.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'P84 Buyer')
         on conflict (id) do nothing`,
        [buyer],
      );
      await svc(as, `select public.ensure_plan_assignment($1::uuid, 'buyer')`, [buyer]);

      const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
      const identity = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, free_requests_used, opted_in_at)
         values ($1, $2, $3, 0, timezone('utc', now()))
         returning id`,
        [phone, `h-${randomUUID()}`, buyer],
      );
      const identityId = identity.rows[0].id;
      const wb = await admin.query(
        `insert into public.whatsapp_buyers (whatsapp_identity_id, display_name, claimed_user_id, claimed_at)
         values ($1, 'P84', $2, timezone('utc', now()))
         returning id`,
        [identityId, buyer],
      );

      const first = await svc(
        as,
        `select public.request_create('whatsapp', null, $1::uuid, $2::uuid, $3::jsonb, $4) as r`,
        [wb.rows[0].id, identityId, JSON.stringify(payload(slug, 'one', 11)), `p84-a-${randomUUID()}`],
      );
      assert.ok(first.rows[0].r?.request_id, 'first WA create should succeed');

      const usage1 = await svc(
        as,
        `select public.usage_count_for_meter($1, 'buyer', 'request') as n`,
        [buyer],
      );
      assert.equal(Number(usage1.rows[0].n), 1, 'linked create must meter buyer plan');

      const snap = await as(signedIn(buyer), (c) =>
        c.query(`select public.get_my_plan_state('buyer') as s`),
      );
      assert.equal(Number(snap.rows[0].s.usage.requests), 1);

      await svc(
        as,
        `select public.request_create('whatsapp', null, $1::uuid, $2::uuid, $3::jsonb, $4) as r`,
        [wb.rows[0].id, identityId, JSON.stringify(payload(slug, 'two', 12)), `p84-b-${randomUUID()}`],
      );
      assert.equal(
        Number(
          (
            await svc(as, `select public.usage_count_for_meter($1, 'buyer', 'request') as n`, [
              buyer,
            ])
          ).rows[0].n,
        ),
        2,
      );

      let blocked = false;
      try {
        await svc(
          as,
          `select public.request_create('whatsapp', null, $1::uuid, $2::uuid, $3::jsonb, $4) as r`,
          [wb.rows[0].id, identityId, JSON.stringify(payload(slug, 'three', 13)), `p84-c-${randomUUID()}`],
        );
      } catch (err) {
        blocked = String(err?.message ?? err).includes('plan_limit_reached');
      }
      assert.equal(blocked, true, 'third Free WA ask must block');
    },
  },
];
