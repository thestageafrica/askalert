import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, run } from '../helpers.mjs';

export const title = 'Prompt 80 end to end: a rename reaches every reader, rollback reverts it, a draft reaches nobody';

/*
 * The readers are the web app, the buyer app, the vendor onboarding, the WhatsApp service and matching.
 * Each one reads the same two public calls (catalog_published_version, catalog_get_published) and reports
 * the version it shows. This file checks the database side of each read. The TypeScript readers have their
 * own unit tests in packages/catalog.
 */
const READERS = ['web', 'app', 'vendor', 'whatsapp', 'matching'];

const call = (as, who, sql, params = []) => run(as, who, sql, params);
const anon = (as, sql, params = []) => as({ role: 'anon' }, (c) => c.query(sql, params));

const doc = (slug, serviceName, extra = {}) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 'typ', name: 'Type' }],
  services: [{ slug: 'svc', name: serviceName, type_slugs: ['typ'] }],
  ...extra,
});

/** What one reader gets on its next read: the version it sees and the service name in its category. */
async function readAs(as, slug) {
  const version = (await anon(as, 'select public.catalog_published_version() as v')).rows[0].v;
  const payload = (await anon(as, 'select public.catalog_get_published() as p')).rows[0].p;
  const category = payload.categories.find((c) => c.category_slug === slug) ?? null;
  return {
    version,
    name: category ? category.services.find((s) => s.slug === 'svc').name : null,
    category,
  };
}

async function createWhatsappBuyer(admin) {
  const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
  const identity = await admin.query(
    'insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id',
    [phone, `hash-${randomUUID()}`],
  );
  const identityId = identity.rows[0].id;
  const buyer = await admin.query(
    'insert into public.whatsapp_buyers (whatsapp_identity_id, display_name) values ($1, $2) returning id',
    [identityId, 'E2E Buyer'],
  );
  return { identityId, buyerId: buyer.rows[0].id };
}

export const tests = [
  {
    name: 'a renamed service is seen by every reader on the next read, and the report shows all readers on the new version',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `aaa-e2e-${tag}`;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug, 'Old name'))]);
      const v1 = (await call(as, ops, "select public.admin_catalog_publish('e2e one') as r")).rows[0].r.version;

      for (const reader of READERS) {
        const seen = await readAs(as, slug);
        assert.equal(seen.version, v1, `${reader} sees version ${v1}`);
        assert.equal(seen.name, 'Old name', `${reader} sees the old name`);
      }

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug, 'New name'))]);
      const v2 = (await call(as, ops, "select public.admin_catalog_publish('e2e two') as r")).rows[0].r.version;
      assert.equal(v2 > v1, true);

      for (const reader of READERS) {
        const seen = await readAs(as, slug);
        assert.equal(seen.version, v2, `${reader} sees the new version on its next read`);
        assert.equal(seen.name, 'New name', `${reader} sees the new name`);
        await anon(as, "select public.report_catalog_surface($1, $2, 0)", [reader, v2]);
      }

      const health = (await call(as, ops, 'select public.admin_catalog_health() as h')).rows[0].h;
      assert.equal(health.catalog_version, v2);
      const byName = Object.fromEntries(health.surfaces.map((s) => [s.surface, s]));
      for (const reader of READERS) {
        assert.equal(byName[reader].catalog_match, true, `${reader} is on the current version in health`);
      }

      const old = (await as({ role: 'authenticated', sub: '00000000-0000-4000-8000-000000000059' }, (c) =>
        c.query('select public.catalog_get_version($1) as p', [v1]))).rows[0].p;
      assert.equal(old.categories.find((c) => c.category_slug === slug).services[0].name, 'Old name', 'the old version is unchanged');
    },
  },
  {
    name: 'a WhatsApp request and an app request made after the rename use the new version and its service',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const buyer = await createWhatsappBuyer(admin);
      const tag = randomUUID().slice(0, 6);
      const slug = `aaa-e2e-req-${tag}`;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug, 'Before rename'))]);
      await call(as, ops, "select public.admin_catalog_publish('req one') as r");
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug, 'After rename'))]);
      const v2 = (await call(as, ops, "select public.admin_catalog_publish('req two') as r")).rows[0].r.version;

      const waPayload = {
        categorySlug: slug,
        locationSlug: 'lagos:lekki',
        typeSlug: 'typ',
        items: [{ serviceSlug: 'svc', quantity: 2, attributes: {} }],
        involvement: 'relay',
        startDate: '2030-01-10',
        summary: 'Test ask',
      };
      const wa = (
        await as({ role: 'service_role' }, (c) =>
          c.query(
            `select public.request_create('whatsapp', null, $1, $2, $3::jsonb, null) as res`,
            [buyer.buyerId, buyer.identityId, JSON.stringify(waPayload)],
          ),
        )
      ).rows[0].res;
      assert.match(wa.request_ref, /^WA-[A-F0-9]{8}$/);
      // A number with no account: the request is saved and held, on the version it was made on (migration 312).
      assert.equal(wa.lifecycle, 'DRAFT');
      assert.equal(wa.waiting, true);

      const waRow = await admin.query(
        `select r.request_source, r.catalog_version_id, r.need_payload->>'catalogVersion' as cv,
                (select count(*)::int from public.request_items i where i.request_id = r.id and i.service_slug = 'svc') as items
           from public.requests r where r.id = $1`,
        [wa.request_id],
      );
      assert.equal(waRow.rows[0].request_source, 'whatsapp');
      assert.equal(Number(waRow.rows[0].cv), v2, 'the WhatsApp request records the version it was made on');
      assert.equal(waRow.rows[0].items, 1);

      const appBuyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [appBuyer, `${appBuyer}@e2e.test`]);
      await admin.query(
        `insert into public.profiles (id, display_name, phone_e164) values ($1, 'App Buyer', '+2348011114444')
         on conflict (id) do nothing`,
        [appBuyer],
      );
      const appRequest = (
        await as({ role: 'authenticated', sub: appBuyer }, (c) =>
          c.query("select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, null, null) as res", [
            slug,
            JSON.stringify({ structured: { typeSlug: 'typ', items: [{ serviceSlug: 'svc', quantity: 1, attributes: {} }] } }),
          ]),
        )
      ).rows[0].res;
      const appVersion = await admin.query(
        `select v.version_number from public.requests r join public.catalog_versions v on v.id = r.catalog_version_id where r.id = $1`,
        [appRequest.request_id],
      );
      assert.equal(appVersion.rows[0].version_number, v2, 'the app request records the same version');
    },
  },
  {
    name: 'rollback reverts every reader at once, and a later publish is still a new version',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `aaa-e2e-rb-${tag}`;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug, 'Original'))]);
      const v1 = (await call(as, ops, "select public.admin_catalog_publish('rb one') as r")).rows[0].r.version;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug, 'Changed'))]);
      const v2 = (await call(as, ops, "select public.admin_catalog_publish('rb two') as r")).rows[0].r.version;
      assert.equal((await readAs(as, slug)).name, 'Changed');

      const rolled = (await call(as, ops, 'select public.admin_catalog_rollback($1, $2) as r', [v1, 'undo rename'])).rows[0].r;
      assert.equal(rolled.restored_from, v1);
      assert.equal(rolled.version > v2, true, 'rollback is a new version');

      for (const reader of READERS) {
        const seen = await readAs(as, slug);
        assert.equal(seen.version, rolled.version, `${reader} is on the rolled back version`);
        assert.equal(seen.name, 'Original', `${reader} shows the old name again`);
      }

      const wa = await createWhatsappBuyer(admin);
      const stillSafe = await as({ role: 'service_role' }, (c) =>
        c.query("select public.request_create('whatsapp', null, $1, $2, $3::jsonb, null) as res", [
          wa.buyerId,
          wa.identityId,
          JSON.stringify({
            categorySlug: slug,
            locationSlug: 'lagos:lekki',
            typeSlug: 'typ',
            items: [{ serviceSlug: 'svc', quantity: 1, attributes: {} }],
            involvement: 'relay',
          }),
        ]),
      );
      assert.ok(stillSafe.rows[0].res.request_id, 'asks still work after a rollback');
    },
  },
  {
    name: 'a draft category appears nowhere: not for readers, not in the categories table, not accepted for a request',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [buyer, `${buyer}@e2e.test`]);
      await admin.query(
        `insert into public.profiles (id, display_name, phone_e164) values ($1, 'App Buyer', '+2348011115555')
         on conflict (id) do nothing`,
        [buyer],
      );
      const wa = await createWhatsappBuyer(admin);
      const tag = randomUUID().slice(0, 6);
      const draftSlug = `aaa-e2e-draft-${tag}`;
      const liveSlug = `aaa-e2e-keep-${tag}`;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(liveSlug, 'Live name'))]);
      await call(as, ops, "select public.admin_catalog_publish('keep') as r");

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(draftSlug, 'Draft service', { status: 'draft' })),
      ]);
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(liveSlug, 'Edited, not published'))]);

      for (const reader of READERS) {
        const seen = await readAs(as, draftSlug);
        assert.equal(seen.category, null, `${reader} does not see the draft category`);
        assert.equal((await readAs(as, liveSlug)).name, 'Live name', `${reader} does not see an unpublished edit`);
      }

      const categoryRows = await admin.query('select slug from public.categories where slug = $1', [draftSlug]);
      assert.equal(categoryRows.rows.length, 0, 'the categories table has no row for the draft');

      await assert.rejects(
        () =>
          as({ role: 'authenticated', sub: buyer }, (c) =>
            c.query("select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, null, null)", [
              draftSlug,
              JSON.stringify({ structured: { items: [{ serviceSlug: 'svc', quantity: 1, attributes: {} }] } }),
            ]),
          ),
        /category_not_found/,
      );
      await assert.rejects(
        () =>
          as({ role: 'service_role' }, (c) =>
            c.query("select public.request_create('whatsapp', null, $1, $2, $3::jsonb, null)", [
              wa.buyerId,
              wa.identityId,
              JSON.stringify({
                categorySlug: draftSlug,
                locationSlug: 'lagos:lekki',
                typeSlug: 'typ',
                items: [{ serviceSlug: 'svc', quantity: 1, attributes: {} }],
                involvement: 'relay',
              }),
            ]),
          ),
        /category_not_found/,
      );

      const adminState = (await call(as, ops, 'select public.admin_catalog_get_state() as s')).rows[0].s;
      assert.ok(adminState.drafts.some((d) => d.category_slug === draftSlug), 'the admin still sees the draft to finish it');
    },
  },
];