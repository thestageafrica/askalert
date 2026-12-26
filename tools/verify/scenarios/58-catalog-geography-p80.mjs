import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, run, signedIn } from '../helpers.mjs';

export const title = 'Prompt 80: catalog and geography, drafts, publish, rollback, pinning, health, permissions';

const doc = (slug, extra = {}) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
  ...extra,
});

/** A buyer request for a category this file published: its one type and one service. */
const askFor = (slug) => [
  slug,
  JSON.stringify({ structured: { typeSlug: 't1', items: [{ serviceSlug: 's1', quantity: 1, attributes: {} }] } }),
];

const node = (id, slug, level, parentId, extra = {}) => ({
  id,
  parentId,
  level,
  slug,
  name: `Place ${slug}`,
  aliases: [],
  isStatewide: false,
  status: 'active',
  sort: 0,
  ...extra,
});

const geoDoc = (suffix, extra = {}) => ({
  nodes: [
    node(`c-${suffix}`, `country-${suffix}`, 'country', null),
    node(`s-${suffix}`, `state-${suffix}`, 'state', `c-${suffix}`),
    node(`a-${suffix}`, `area-${suffix}`, 'area', `s-${suffix}`),
  ],
  redirects: [],
  category_activation: {},
  ...extra,
});

const call = (as, who, sql, params = []) => run(as, who, sql, params);
const anon = (as, sql, params = []) => as({ role: 'anon' }, (c) => c.query(sql, params));
const asMember = (as, sql, params = []) =>
  as({ role: 'authenticated', sub: '00000000-0000-4000-8000-000000000058' }, (c) => c.query(sql, params));
const service = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

async function createBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@buyer.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'Test Buyer', '+2348011113333')
     on conflict (id) do nothing`,
    [userId],
  );
  return userId;
}

export const tests = [
  {
    name: 'only super admin and operations can save and publish; other admins read; outsiders and anon are refused',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const support = await createAdmin(admin, 'admin_support');
      const outsider = { userId: randomUUID() };
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [outsider.userId, `${outsider.userId}@x.test`]);

      const slug = `perm-${randomUUID().slice(0, 6)}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);

      await assert.rejects(
        () => call(as, support, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]),
        /not_authorised/,
      );
      await assert.rejects(
        () => call(as, support, "select public.admin_catalog_publish('try')"),
        /not_authorised/,
      );
      await assert.rejects(
        () => call(as, support, 'select public.admin_geo_save_draft($1::jsonb)', [JSON.stringify(geoDoc('perm'))]),
        /not_authorised/,
      );
      await assert.rejects(
        () => call(as, outsider, 'select public.admin_catalog_get_state()'),
        /not_authorised/,
      );
      await assert.rejects(() => anon(as, 'select public.admin_catalog_get_state()'), /permission denied/);
      await assert.rejects(() => anon(as, "select public.admin_catalog_publish('x')"), /permission denied/);

      const state = await call(as, support, 'select public.admin_catalog_get_state() as s');
      assert.ok(state.rows[0].s.drafts.some((d) => d.category_slug === slug), 'read-only admin can read drafts');
    },
  },
  {
    name: 'publish needs a note and valid categories; draft stays hidden; anyone can read what is published',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const live = `live-${tag}`;
      const hidden = `hidden-${tag}`;
      const pilot = `pilot-${tag}`;

      for (const bad of [
        doc('Bad Slug'),
        doc(`x-${tag}`, { category_name: '  ' }),
        doc(`x-${tag}`, { types: [] }),
        doc(`x-${tag}`, { services: [] }),
        doc(`x-${tag}`, { status: 'weird' }),
        doc(`x-${tag}`, { status: 'archived' }),
      ]) {
        await assert.rejects(
          () => call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(bad)]),
          /invalid_slug|name_required|types_required|services_required|invalid_status|redirect_required/,
        );
      }

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(live))]);
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(hidden, { status: 'draft' }))]);
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(pilot, { status: 'active' })),
      ]);

      await assert.rejects(() => call(as, ops, "select public.admin_catalog_publish('   ')"), /change_note_required/);

      const before = (await anon(as, 'select public.catalog_published_version() as v')).rows[0].v;
      const published = await call(as, ops, "select public.admin_catalog_publish('First p80 publish') as r");
      const version = published.rows[0].r.version;
      assert.equal(version > before, true, 'version moves forward');

      const seen = await anon(as, 'select public.catalog_get_published() as p');
      const payload = seen.rows[0].p;
      assert.equal(payload.version, version);
      const slugs = payload.categories.map((c) => c.category_slug);
      assert.ok(slugs.includes(live), 'live category is published');
      assert.ok(!slugs.includes(hidden), 'draft category is hidden from the published catalog');
      assert.equal(payload.categories.find((c) => c.category_slug === pilot).status, 'live', '"active" is stored as live');

      const synced = await admin.query('select slug, status from public.categories where slug = any($1::text[])', [[live, hidden]]);
      assert.deepEqual(
        synced.rows.map((r) => r.slug),
        [live],
        'the categories table follows the published catalog and never gets a row for a draft that was never published',
      );

      const audit = await admin.query(
        "select count(*)::int as n from public.audit_log where action in ('catalog_draft_saved','catalog_published') and payload::text like $1",
        [`%${tag}%`],
      );
      assert.ok(audit.rows[0].n >= 3, 'saves and the publish are written to the audit log');
    },
  },
  {
    name: 'rollback publishes the old snapshot again as a new version, hides later categories, and keeps old versions readable',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const keep = `keep-${tag}`;
      const later = `later-${tag}`;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(keep, { category_name: 'Original name' })),
      ]);
      const first = (await call(as, ops, "select public.admin_catalog_publish('v-a') as r")).rows[0].r.version;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(keep, { category_name: 'Renamed' })),
      ]);
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(later))]);
      const second = (await call(as, ops, "select public.admin_catalog_publish('v-b') as r")).rows[0].r.version;
      assert.equal(second > first, true);

      const rolled = (await call(as, ops, 'select public.admin_catalog_rollback($1) as r', [first])).rows[0].r;
      assert.equal(rolled.restored_from, first);
      assert.equal(rolled.version > second, true, 'rollback is a new version, not a rewrite');

      const now = (await anon(as, 'select public.catalog_get_published() as p')).rows[0].p;
      assert.equal(now.version, rolled.version);
      assert.equal(now.categories.find((c) => c.category_slug === keep).category_name, 'Original name');
      assert.ok(!now.categories.some((c) => c.category_slug === later), 'a category added later is hidden after rollback');

      const kept = await admin.query('select doc from public.catalog_drafts where category_slug = $1', [later]);
      assert.equal(kept.rows[0].doc.status, 'draft', 'the later category is kept as a draft, not deleted');

      const old = (await asMember(as, 'select public.catalog_get_version($1) as p', [second])).rows[0].p;
      assert.equal(old.categories.find((c) => c.category_slug === keep).category_name, 'Renamed', 'old versions stay readable');

      await assert.rejects(() => call(as, ops, 'select public.admin_catalog_rollback(999999)'), /version_not_found/);
    },
  },
  {
    name: 'a request keeps the catalog version it was created with after a newer one is published',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const buyer = await createBuyer(admin);
      const tag = randomUUID().slice(0, 6);
      const slug = `pin-${tag}`;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug, { category_name: 'Before' })),
      ]);
      const pinnedVersion = (await call(as, ops, "select public.admin_catalog_publish('pin-1') as r")).rows[0].r.version;

      const created = await as({ role: 'authenticated', sub: buyer }, (c) =>
        c.query("select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, null, null) as res", askFor(slug)),
      );
      const requestId = created.rows[0].res.request_id;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug, { category_name: 'After' })),
      ]);
      const newer = (await call(as, ops, "select public.admin_catalog_publish('pin-2') as r")).rows[0].r.version;
      assert.equal(newer > pinnedVersion, true);

      const pinned = await admin.query(
        `select v.version_number from public.requests r
           join public.catalog_versions v on v.id = r.catalog_version_id
          where r.id = $1`,
        [requestId],
      );
      assert.equal(pinned.rows[0].version_number, pinnedVersion, 'request still points at the version it was made with');

      const stillThere = (await asMember(as, 'select public.catalog_get_version($1) as p', [pinnedVersion])).rows[0].p;
      assert.equal(stillThere.categories.find((c) => c.category_slug === slug).category_name, 'Before');
    },
  },
  {
    name: 'a quote and a booking keep the catalog version of their request, even after a rollback',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const buyer = await createBuyer(admin);
      const vendor = await createVendor(admin, as);
      await admin.query(
        `insert into public.profiles (id, display_name, phone_e164)
         values ($1, 'Test Vendor', '+2348099997777')
         on conflict (id) do nothing`,
        [vendor.userId],
      );
      const tag = randomUUID().slice(0, 6);
      const slug = `pinq-${tag}`;

      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      const pinnedVersion = (await call(as, ops, "select public.admin_catalog_publish('q-1') as r")).rows[0].r.version;

      const created = (
        await as({ role: 'authenticated', sub: buyer }, (c) =>
          c.query("select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, null, null) as res", askFor(slug)),
        )
      ).rows[0].res;

      // A newer version, then a rollback to the first one. The quote must still point at the first.
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug, { category_name: 'Changed' })),
      ]);
      await call(as, ops, "select public.admin_catalog_publish('q-2') as r");
      await call(as, ops, 'select public.admin_catalog_rollback($1, $2) as r', [pinnedVersion, 'back']);

      const offerId = (
        await admin.query(
          `insert into public.offers (mission_id, vendor_profile_id, vendor_user_id, amount_minor, message)
           values ($1, $2, $3, 4500000, 'Can visit tomorrow.') returning id`,
          [created.mission_id, vendor.profileId, vendor.userId],
        )
      ).rows[0].id;
      const bookingId = (
        await admin.query(
          `insert into public.bookings (mission_id, offer_id, buyer_user_id, vendor_profile_id, vendor_user_id, status, total_minor)
           values ($1, $2, $3, $4, $5, 'awaiting_payment', 4500000) returning id`,
          [created.mission_id, offerId, buyer, vendor.profileId, vendor.userId],
        )
      ).rows[0].id;

      const offerPin = await admin.query(
        `select v.version_number from public.offers o
           join public.catalog_versions v on v.id = o.catalog_version_id where o.id = $1`,
        [offerId],
      );
      const bookingPin = await admin.query(
        `select v.version_number from public.bookings b
           join public.catalog_versions v on v.id = b.catalog_version_id where b.id = $1`,
        [bookingId],
      );
      assert.equal(offerPin.rows[0].version_number, pinnedVersion, 'quote keeps its request version');
      assert.equal(bookingPin.rows[0].version_number, pinnedVersion, 'booking keeps its request version');
    },
  },
  {
    name: 'geography: validates nodes, publishes, keeps category activation, rolls back, and only ops can write',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);

      const dupSlug = geoDoc(tag);
      dupSlug.nodes[2].slug = dupSlug.nodes[1].slug;
      const orphan = geoDoc(tag);
      orphan.nodes[2].parentId = 'missing';
      const badLevel = geoDoc(tag);
      badLevel.nodes[2].level = 'planet';
      for (const [bad, pattern] of [
        [dupSlug, /duplicate_slug/],
        [orphan, /missing_parent/],
        [badLevel, /node_invalid/],
        [{ nodes: [] }, /nodes_count_invalid/],
        [{}, /nodes_required/],
      ]) {
        await assert.rejects(
          () => call(as, ops, 'select public.admin_geo_save_draft($1::jsonb)', [JSON.stringify(bad)]),
          pattern,
        );
      }
      await assert.rejects(() => call(as, ops, "select public.admin_geo_publish('   ')"), /change_note_required/);

      const v1doc = geoDoc(`${tag}a`, { category_activation: { events: [`area-${tag}a`] } });
      await call(as, ops, 'select public.admin_geo_save_draft($1::jsonb)', [JSON.stringify(v1doc)]);
      const v1 = (await call(as, ops, "select public.admin_geo_publish('geo one') as r")).rows[0].r.version;

      const v2doc = geoDoc(`${tag}b`);
      await call(as, ops, 'select public.admin_geo_save_draft($1::jsonb)', [JSON.stringify(v2doc)]);
      const v2 = (await call(as, ops, "select public.admin_geo_publish('geo two') as r")).rows[0].r.version;
      assert.equal(v2 > v1, true);

      const current = (await anon(as, 'select public.geo_get_published() as p')).rows[0].p;
      assert.equal(current.version, v2);
      assert.ok(current.nodes.some((n) => n.slug === `area-${tag}b`));

      const rolled = (await call(as, ops, 'select public.admin_geo_rollback($1) as r', [v1])).rows[0].r;
      assert.equal(rolled.version > v2, true);
      const after = (await anon(as, 'select public.geo_get_published() as p')).rows[0].p;
      assert.deepEqual(after.category_activation, { events: [`area-${tag}a`] });
      assert.ok(after.nodes.some((n) => n.slug === `area-${tag}a`));

      const older = (await asMember(as, 'select public.geo_get_version($1) as p', [v2])).rows[0].p;
      assert.ok(older.nodes.some((n) => n.slug === `area-${tag}b`), 'old geography versions stay readable');
    },
  },
  {
    name: 'surfaces report their version, health shows mismatches, and a report cannot claim a future version',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(`health-${tag}`))]);
      const published = (await call(as, ops, "select public.admin_catalog_publish('health') as r")).rows[0].r.version;
      const geoVersion = (await anon(as, 'select public.geo_published_version() as v')).rows[0].v;

      await anon(as, "select public.report_catalog_surface('web', $1, $2)", [published, geoVersion]);
      await anon(as, "select public.report_catalog_surface('whatsapp', $1, 0)", [published - 1]);
      await anon(as, "select public.report_catalog_surface('app', $1, 0)", [published + 500]);
      await assert.rejects(() => anon(as, "select public.report_catalog_surface('hacker', 1, 1)"), /invalid_surface/);

      const health = (await call(as, ops, 'select public.admin_catalog_health() as h')).rows[0].h;
      assert.equal(health.catalog_version, published);
      const byName = Object.fromEntries(health.surfaces.map((s) => [s.surface, s]));
      assert.equal(byName.web.catalog_match, true);
      assert.equal(byName.whatsapp.catalog_match, false, 'a surface on an older version is flagged');
      assert.equal(byName.app.catalog_version, published, 'a report cannot claim a version that is not published');
      assert.equal(health.readiness_gate, 15);
      const row = health.live_categories.find((c) => c.slug === `health-${tag}`);
      assert.ok(row, 'live categories are listed');
      assert.equal(row.approved_vendors, 0);
      assert.equal(row.ready, false, 'a live category with too few vendors is flagged');

      await assert.rejects(
        () => call(as, { userId: randomUUID() }, 'select public.admin_catalog_health()'),
        /not_authorised|violates foreign key|permission denied/,
      );
    },
  },
  {
    name: 'a browser can no longer write to the catalog or geography tables directly',
    async run({ admin, as }) {
      const buyer = await createBuyer(admin);
      const tag = randomUUID().slice(0, 6);
      const attempts = [
        ['anon', { role: 'anon' }, `insert into public.categories (slug, name, icon, status) values ('hack-${tag}', 'x', 'x', 'live')`],
        ['signed in', signedIn(buyer), `insert into public.categories (slug, name, icon, status) values ('hack2-${tag}', 'x', 'x', 'live')`],
        ['anon', { role: 'anon' }, "update public.areas set name = 'hacked'"],
        ['signed in', signedIn(buyer), "update public.geo_nodes set name = 'hacked'"],
        ['anon', { role: 'anon' }, "update public.catalog_versions set change_note = 'hacked'"],
        ['signed in', signedIn(buyer), 'delete from public.catalog_drafts'],
      ];
      for (const [who, ctx, sql] of attempts) {
        let changed = 0;
        try {
          const result = await as(ctx, (c) => c.query(sql));
          changed = result.rowCount ?? 0;
        } catch (error) {
          assert.match(String(error.message), /row-level security|permission denied/, `${who}: ${sql}`);
        }
        assert.equal(changed, 0, `${who} must not change rows: ${sql}`);
      }
      const intact = await admin.query("select count(*)::int as n from public.categories where slug like 'hack%'");
      assert.equal(intact.rows[0].n, 0);

      // A signed-out visitor reads the catalogue through the published snapshot, not the table (migration 300).
      await assert.rejects(() => anon(as, 'select count(*)::int as n from public.categories'), /permission denied/);
      const read = await anon(as, 'select public.catalog_published_version() as v');
      assert.equal(typeof read.rows[0].v, 'number');
    },
  },
  {
    name: 'resolving a gap clears it, writes an audit entry, and is limited to super admin and operations',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const support = await createAdmin(admin, 'admin_support');
      const gap = await admin.query(
        `insert into public.catalog_gaps (term, normalized_term, suggestions)
         values ('gele tying', $1, '[]'::jsonb) returning id`,
        [`gele-${randomUUID().slice(0, 6)}`],
      );
      const id = gap.rows[0].id;

      await assert.rejects(() => call(as, support, 'select public.admin_catalog_resolve_gap($1)', [id]), /not_authorised/);
      await call(as, ops, 'select public.admin_catalog_resolve_gap($1)', [id]);
      const left = await admin.query('select count(*)::int as n from public.catalog_gaps where id = $1', [id]);
      assert.equal(left.rows[0].n, 0);
      const audit = await admin.query(
        "select count(*)::int as n from public.audit_log where action = 'catalog_gap_resolved' and record_id = $1",
        [id],
      );
      assert.equal(audit.rows[0].n, 1);
      // service role can still read published data for the Edge Function
      const svc = await service(as, 'select public.catalog_published_version() as v');
      assert.equal(typeof svc.rows[0].v, 'number');
    },
  },
];
