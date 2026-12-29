import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignHighRequestPlan, createAdmin, signedIn } from '../helpers.mjs';

export const title = 'Prompt 81: one request service for every channel (validation, idempotency, dedupe, limits, lifecycle, events, parity)';

const call = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const anon = (as, sql, params = []) => as({ role: 'anon' }, (c) => c.query(sql, params));
const asUser = (as, userId, sql, params = []) => as(signedIn(userId), (c) => c.query(sql, params));

const doc = (slug, extra = {}) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [
    { slug: 's1', name: 'Service one', type_slugs: ['t1'] },
    { slug: 's2', name: 'Service two', type_slugs: ['t1'] },
  ],
  ...extra,
});

/** A valid ask. Each test changes one part of it. */
const base = (categorySlug, extra = {}) => ({
  categorySlug,
  locationSlug: 'lagos:lekki',
  typeSlug: 't1',
  items: [{ serviceSlug: 's1', quantity: 1 }],
  involvement: 'relay',
  startDate: '2030-01-10',
  ...extra,
});

const without = (payload, key) => {
  const copy = { ...payload };
  delete copy[key];
  return copy;
};

/** Create an ask through the server function, as the service role (the WhatsApp path). */
function createAs(as, { channel = 'whatsapp', buyerUserId = null, identity = null, payload, key = null }) {
  return svc(
    as,
    'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
    [channel, buyerUserId, identity?.buyerId ?? null, identity?.identityId ?? null, JSON.stringify(payload), key],
  ).then((r) => r.rows[0].res);
}

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@p81.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P81 Buyer', $2) on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function newIdentity(admin) {
  const phone = `+23481${Math.floor(10000000 + Math.random() * 89999999)}`;
  const id = await admin.query(
    'insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id',
    [phone, `hash-${randomUUID()}`],
  );
  const identityId = id.rows[0].id;
  const buyer = await admin.query(
    'insert into public.whatsapp_buyers (whatsapp_identity_id, display_name) values ($1, $2) returning id',
    [identityId, 'P81 WA Buyer'],
  );
  return { identityId, buyerId: buyer.rows[0].id };
}

/** A number linked to an account. Since migration 312 a request from a number with no account waits as a DRAFT. */
async function linkedIdentity(admin, as) {
  const identity = await newIdentity(admin);
  const userId = await newBuyer(admin);
  await admin.query("insert into public.verified_phones (phone_e164, user_id, method) select phone_e164, $2, 'whatsapp_signup' from public.whatsapp_identities where id = $1", [identity.identityId, userId]);
  const linked = (await svc(as, 'select public.link_whatsapp_identity_to_user($1, $2) as r', [identity.identityId, userId])).rows[0].r;
  assert.equal(linked.ok, true);
  return identity;
}

/** Read the TypeScript lifecycle module as text. The verify run does not build packages. */
function readLifecycleSource() {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(join(here, '..', '..', '..', 'packages', 'core', 'src', 'request-lifecycle.ts'), 'utf8');
}

const quoted = (text) => [...text.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);

export const tests = [
  {
    name: 'only the server may create a request: anon and signed-in users are refused, and the service role is accepted',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-auth-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 auth') as r");
      const buyer = await newBuyer(admin);
      const payload = JSON.stringify(base(slug));

      await assert.rejects(
        () => anon(as, "select public.request_create('app', null, null, null, $1::jsonb, null)", [payload]),
        /permission denied/,
      );
      await assert.rejects(
        () => asUser(as, buyer, "select public.request_create('app', $1, null, null, $2::jsonb, null)", [buyer, payload]),
        /permission denied/,
      );
      await assert.rejects(
        () => asUser(as, buyer, 'select public.request_record_event(gen_random_uuid(), $1, $2, null, $3::jsonb)', [
          'created',
          'app',
          '{}',
        ]),
        /permission denied/,
      );

      const ok = await createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug) });
      assert.ok(ok.request_id, 'the service role can create');
    },
  },
  {
    name: 'every bad payload is refused with its own reason, and nothing is written for any of them',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-val-${tag}`;
      const paused = `p81-paused-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(paused, { status: 'paused' })),
      ]);
      await call(as, ops, "select public.admin_catalog_publish('p81 validation') as r");
      const buyer = await newBuyer(admin);

      const before = (await admin.query('select count(*)::int as n from public.requests where buyer_key = $1', [`user:${buyer}`]))
        .rows[0].n;

      const cases = [
        ['category_required', without(base(slug), 'categorySlug')],
        ['location_required', without(base(slug), 'locationSlug')],
        ['category_not_found', base(`nope-${tag}`)],
        ['category_paused', base(paused)],
        ['type_not_found', base(slug, { typeSlug: 't9' })],
        ['involvement_invalid', base(slug, { involvement: 'boss' })],
        ['text_too_long', base(slug, { title: 'x'.repeat(161) })],
        ['items_required', without(base(slug), 'items')],
        ['items_required', base(slug, { items: [] })],
        ['items_required', base(slug, { items: { serviceSlug: 's1', quantity: 1 } })],
        [
          'items_too_many',
          base(slug, { items: Array.from({ length: 31 }, (_, i) => ({ serviceSlug: `x${i}`, quantity: 1 })) }),
        ],
        [
          'duplicate_service',
          base(slug, {
            items: [
              { serviceSlug: 's1', quantity: 1 },
              { serviceSlug: 's1', quantity: 2 },
            ],
          }),
        ],
        ['service_not_found', base(slug, { items: [{ serviceSlug: 'nope', quantity: 1 }] })],
        ['quantity_invalid', base(slug, { items: [{ serviceSlug: 's1', quantity: 0 }] })],
        ['quantity_invalid', base(slug, { items: [{ serviceSlug: 's1', quantity: 1001 }] })],
        ['quantity_invalid', base(slug, { items: [{ serviceSlug: 's1', quantity: 'many' }] })],
        ['item_invalid', base(slug, { items: [{ serviceSlug: 's1', quantity: 1, attributes: [1] }] })],
        ['date_in_past', base(slug, { startDate: '2020-01-01' })],
        ['date_invalid', base(slug, { startDate: '10/01/2030' })],
        ['date_invalid', base(slug, { startDate: '2030-02-30' })],
        ['date_invalid', base(slug, { endDate: '2030-01-01' })],
        ['budget_invalid', base(slug, { budgetMinMinor: 1.5 })],
        ['budget_invalid', base(slug, { budgetMaxMinor: -5 })],
        ['budget_invalid', base(slug, { budgetMinMinor: '5000' })],
        ['budget_invalid', base(slug, { budgetMinMinor: 900, budgetMaxMinor: 100 })],
      ];

      for (const [code, payload] of cases) {
        await assert.rejects(
          () => createAs(as, { channel: 'app', buyerUserId: buyer, payload }),
          new RegExp(code),
          `${code} for ${JSON.stringify(payload).slice(0, 80)}`,
        );
      }

      await assert.rejects(() => createAs(as, { channel: 'sms', buyerUserId: buyer, payload: base(slug) }), /channel_invalid/);
      await assert.rejects(() => createAs(as, { channel: 'app', buyerUserId: null, payload: base(slug) }), /buyer_required/);
      await assert.rejects(
        () => svc(as, "select public.request_create('app', $1, null, null, '[]'::jsonb, null)", [buyer]),
        /payload_invalid/,
      );
      await assert.rejects(
        () => createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug), key: '   ' }),
        /idempotency_key_invalid/,
      );

      const after = (await admin.query('select count(*)::int as n from public.requests where buyer_key = $1', [`user:${buyer}`]))
        .rows[0].n;
      assert.equal(after, before, 'a refused ask writes no request');
    },
  },
  {
    name: 'a valid ask writes one request, its items, its mission, and a created event; the caller cannot pick the catalog version',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-ok-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      const version = (await call(as, ops, "select public.admin_catalog_publish('p81 ok') as r")).rows[0].r.version;
      const buyer = await newBuyer(admin);

      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug, {
          items: [
            { serviceSlug: 's1', quantity: 2, attributes: { size: 'L' } },
            { serviceSlug: 's2', quantity: 1 },
          ],
          budgetMaxMinor: 500000,
          catalogVersion: 999,
        }),
      });
      assert.match(made.request_ref, /^ASK-[A-F0-9]{8}$/);
      assert.equal(made.lifecycle, 'MATCHING');
      assert.equal(made.replayed, false);
      assert.equal(made.deduped, false);

      const req = (
        await admin.query(
          `select r.status::text, r.lifecycle::text, r.buyer_key, r.request_source, r.need_payload, r.budget_max_minor,
                  v.version_number
             from public.requests r left join public.catalog_versions v on v.id = r.catalog_version_id
            where r.id = $1`,
          [made.request_id],
        )
      ).rows[0];
      assert.equal(req.status, 'active');
      assert.equal(req.lifecycle, 'MATCHING');
      assert.equal(req.buyer_key, `user:${buyer}`);
      assert.equal(req.request_source, 'web');
      assert.equal(req.budget_max_minor, 500000);
      assert.equal(req.version_number, version);
      assert.equal(req.need_payload.catalogVersion, version, 'the stored version is the published one, not the caller value');

      const items = await admin.query(
        'select service_slug, quantity, attributes from public.request_items where request_id = $1 order by sort_order',
        [made.request_id],
      );
      assert.deepEqual(items.rows, [
        { service_slug: 's1', quantity: 2, attributes: { size: 'L' } },
        { service_slug: 's2', quantity: 1, attributes: {} },
      ]);

      const mission = await admin.query('select status::text from public.missions where request_id = $1', [made.request_id]);
      assert.deepEqual(mission.rows.map((r) => r.status), ['SEARCHING']);

      const events = await admin.query(
        'select kind, channel from public.request_events where request_id = $1 order by created_at, id',
        [made.request_id],
      );
      assert.deepEqual(
        events.rows.map((e) => e.kind).sort(),
        ['created', 'matched', 'state_changed'],
        'created, matching, and the move to MATCHING are recorded',
      );
      assert.equal(events.rows.find((e) => e.kind === 'created').channel, 'app');
    },
  },
  {
    name: 'the same idempotency key from the same buyer gives back the same request and writes nothing new',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-idem-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 idem') as r");
      const buyer = await newBuyer(admin);
      const other = await newBuyer(admin);
      const key = `idem-${tag}`;

      const first = await createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug), key });
      const replay = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug, { budgetMaxMinor: 999900 }),
        key,
      });
      assert.equal(replay.request_id, first.request_id, 'the replay returns the first request');
      assert.equal(replay.replayed, true);

      const count = await admin.query('select count(*)::int as n from public.requests where buyer_key = $1', [`user:${buyer}`]);
      assert.equal(count.rows[0].n, 1, 'no second request for the same key');
      const events = await admin.query('select count(*)::int as n from public.request_events where request_id = $1', [first.request_id]);
      assert.equal(events.rows[0].n, 3, 'no new events on replay (created, state_changed, matched)');

      const elsewhere = await createAs(as, { channel: 'app', buyerUserId: other, payload: base(slug), key });
      assert.notEqual(elsewhere.request_id, first.request_id, 'the key is scoped to one buyer');
    },
  },
  {
    name: 'a near-identical ask within ten minutes is deduped; after ten minutes it is a new request',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-dedupe-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 dedupe') as r");
      const buyer = await newBuyer(admin);
      const other = await newBuyer(admin);
      await assignHighRequestPlan(admin, buyer);
      await assignHighRequestPlan(admin, other);

      const first = await createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug) });
      const again = await createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug) });
      assert.equal(again.request_id, first.request_id);
      assert.equal(again.deduped, true);

      const sameAskOtherBuyer = await createAs(as, { channel: 'app', buyerUserId: other, payload: base(slug) });
      assert.notEqual(sameAskOtherBuyer.request_id, first.request_id, 'dedupe is per buyer');

      const differs = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug, { items: [{ serviceSlug: 's2', quantity: 1 }] }),
      });
      assert.notEqual(differs.request_id, first.request_id, 'a different service is a different ask');

      await admin.query("update public.requests set created_at = now() - interval '11 minutes' where id = $1", [first.request_id]);
      const later = await createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug) });
      assert.notEqual(later.request_id, first.request_id, 'after ten minutes the same ask is new');
      assert.equal(later.deduped, false);
    },
  },
  {
    name: 'abuse limits: ten asks an hour and thirty a day per buyer, then too_many_requests; ops can change the caps',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const support = await createAdmin(admin, 'admin_support');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-limit-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 limit') as r");
      const buyer = await newBuyer(admin);
      await assignHighRequestPlan(admin, buyer);
      let n = 0;
      const next = () => ({ channel: 'app', buyerUserId: buyer, payload: base(slug, { budgetMaxMinor: (n += 1) * 100 }) });

      const defaults = (await call(as, ops, 'select public.get_request_abuse_limits() as r')).rows[0].r;
      assert.equal(defaults.perHour, 10);
      assert.equal(defaults.perDay, 30);
      await assert.rejects(() => call(as, support, 'select public.set_request_abuse_limits(5, 10)'), /not_authorised/);

      for (let i = 0; i < 10; i += 1) {
        await createAs(as, next());
      }
      await assert.rejects(() => createAs(as, next()), /too_many_requests/, 'the eleventh ask in an hour is refused');

      await admin.query("update public.requests set created_at = now() - interval '2 hours' where buyer_key = $1", [`user:${buyer}`]);
      for (let i = 0; i < 10; i += 1) {
        await createAs(as, next());
      }
      await admin.query("update public.requests set created_at = now() - interval '2 hours' where buyer_key = $1", [`user:${buyer}`]);
      for (let i = 0; i < 10; i += 1) {
        await createAs(as, next());
      }
      await admin.query("update public.requests set created_at = now() - interval '2 hours' where buyer_key = $1", [`user:${buyer}`]);

      await assert.rejects(() => createAs(as, next()), /too_many_requests/, 'thirty asks in a day is the daily cap');
      const total = await admin.query('select count(*)::int as n from public.requests where buyer_key = $1', [`user:${buyer}`]);
      assert.equal(total.rows[0].n, 30, 'the refused asks are not written');

      // Ops raises the hourly cap; a fresh buyer can then create 12 in an hour.
      await call(as, ops, 'select public.set_request_abuse_limits(12, 40) as r');
      const raised = (await call(as, ops, 'select public.get_request_abuse_limits() as r')).rows[0].r;
      assert.equal(raised.perHour, 12);
      const other = await newBuyer(admin);
      await assignHighRequestPlan(admin, other);
      let m = 0;
      for (let i = 0; i < 12; i += 1) {
        await createAs(as, {
          channel: 'app',
          buyerUserId: other,
          payload: base(slug, { budgetMaxMinor: (m += 1) * 50 }),
        });
      }
      await assert.rejects(
        () =>
          createAs(as, {
            channel: 'app',
            buyerUserId: other,
            payload: base(slug, { budgetMaxMinor: 999 }),
          }),
        /too_many_requests/,
      );
      // Restore pilot defaults so later tests keep the original numbers.
      await call(as, ops, 'select public.set_request_abuse_limits(10, 30) as r');
    },
  },
  {
    name: 'the app and WhatsApp write the same rows and events; only the source, the ref and the channel differ',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-parity-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      const version = (await call(as, ops, "select public.admin_catalog_publish('p81 parity') as r")).rows[0].r.version;
      const buyer = await newBuyer(admin);
      const identity = await linkedIdentity(admin, as);

      const items = [
        { serviceSlug: 's1', quantity: 2, attributes: { size: 'L' } },
        { serviceSlug: 's2', quantity: 1 },
      ];
      const appRequest = (
        await asUser(
          as,
          buyer,
          "select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, null, 500000) as res",
          [slug, JSON.stringify({ structured: { typeSlug: 't1', startDate: '2030-01-10', items, involvement: 'relay' } })],
        )
      ).rows[0].res;
      const waRequest = await createAs(as, {
        channel: 'whatsapp',
        identity,
        payload: base(slug, { items, budgetMaxMinor: 500000 }),
      });

      const shape = async (id) => {
        const row = (
          await admin.query(
            `select r.status::text, r.lifecycle::text, r.category_slug, r.area_slug, r.budget_max_minor, r.currency,
                    r.catalog_version_id, r.need_payload->>'catalogVersion' as cv, r.request_source,
                    (select count(*)::int from public.request_items i where i.request_id = r.id) as item_count,
                    (select status::text from public.missions m where m.request_id = r.id) as mission
               from public.requests r where r.id = $1`,
            [id],
          )
        ).rows[0];
        const its = await admin.query(
          'select service_slug, quantity, attributes from public.request_items where request_id = $1 order by sort_order',
          [id],
        );
        const evs = await admin.query('select kind, channel from public.request_events where request_id = $1', [id]);
        return {
          row,
          items: its.rows,
          events: evs.rows.map((e) => `${e.kind}:${e.channel}`).sort(),
        };
      };
      const app = await shape(appRequest.request_id);
      const wa = await shape(waRequest.request_id);

      assert.equal(app.row.request_source, 'web');
      assert.equal(wa.row.request_source, 'whatsapp');
      assert.equal(app.row.cv, String(version));
      assert.equal(wa.row.cv, String(version));
      assert.deepEqual(
        { ...app.row, request_source: null, cv: null },
        { ...wa.row, request_source: null, cv: null },
        'same status, lifecycle, category, area, budget, currency, version and mission',
      );
      assert.deepEqual(app.items, wa.items, 'same items');
      assert.equal(app.row.mission, 'SEARCHING');
      assert.deepEqual(app.events, ['created:app', 'matched:system', 'state_changed:system']);
      assert.deepEqual(wa.events, ['created:whatsapp', 'matched:system', 'state_changed:system']);

      // A number with no account: the request is saved and waits, with no vendor search.
      const waiting = await shape((await createAs(as, { channel: 'whatsapp', identity: await newIdentity(admin), payload: base(slug, { items }) })).request_id);
      assert.deepEqual([waiting.row.status, waiting.row.lifecycle], ['waiting_for_account', 'DRAFT']);
      assert.ok(!waiting.events.includes('matched:system'));
    },
  },
  {
    name: 'lifecycle moves only along the allowed table, every move is recorded, and a closed request cannot move',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-life-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 life') as r");
      const identity = await linkedIdentity(admin, as);
      const made = await createAs(as, { channel: 'whatsapp', identity, payload: base(slug) });

      await assert.rejects(
        () => admin.query("update public.requests set lifecycle = 'COMPLETED' where id = $1", [made.request_id]),
        /invalid_transition/,
        'MATCHING to COMPLETED is not allowed',
      );

      for (const next of ['OUTREACH', 'SHORTLISTED', 'BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED']) {
        await admin.query('update public.requests set lifecycle = $1::public.request_lifecycle where id = $2', [next, made.request_id]);
      }
      const now = (await admin.query('select lifecycle::text as l from public.requests where id = $1', [made.request_id])).rows[0].l;
      assert.equal(now, 'CLOSED');

      await assert.rejects(
        () => admin.query("update public.requests set lifecycle = 'MATCHING' where id = $1", [made.request_id]),
        /invalid_transition/,
        'a closed request cannot reopen',
      );

      const moves = await admin.query(
        "select count(*)::int as n from public.request_events where request_id = $1 and kind = 'state_changed'",
        [made.request_id],
      );
      assert.equal(moves.rows[0].n, 7, 'the opening move and six later moves are recorded');
    },
  },
  {
    name: 'a mission change moves the request in step; a move the rules do not allow is skipped, not forced',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-mission-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 mission') as r");
      const identity = await linkedIdentity(admin, as);
      const made = await createAs(as, { channel: 'whatsapp', identity, payload: base(slug) });

      const lifecycleOf = async () =>
        (await admin.query('select lifecycle::text as l from public.requests where id = $1', [made.request_id])).rows[0].l;

      await admin.query("update public.missions set status = 'OUTREACH' where request_id = $1", [made.request_id]);
      assert.equal(await lifecycleOf(), 'OUTREACH');

      await admin.query("update public.missions set status = 'DRAFT' where request_id = $1", [made.request_id]);
      assert.equal(await lifecycleOf(), 'OUTREACH', 'OUTREACH back to SUBMITTED is not allowed, so it is skipped');

      await admin.query("update public.missions set status = 'BOOKED' where request_id = $1", [made.request_id]);
      assert.equal(await lifecycleOf(), 'OUTREACH', 'OUTREACH to BOOKED is not allowed, so it is skipped');

      await admin.query("update public.missions set status = 'CANCELLED' where request_id = $1", [made.request_id]);
      assert.equal(await lifecycleOf(), 'CANCELLED');
    },
  },
  {
    name: 'a buyer cancel ends the request as CANCELLED, and the same ask after a cancel is a new request',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-cancel-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 cancel') as r");
      const buyer = await newBuyer(admin);
      const stranger = await newBuyer(admin);

      const made = (
        await asUser(as, buyer, "select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, null, null) as res", [
          slug,
          JSON.stringify({ structured: { typeSlug: 't1', items: [{ serviceSlug: 's1', quantity: 1 }] } }),
        ])
      ).rows[0].res;

      await assert.rejects(
        () => asUser(as, stranger, 'select public.buyer_cancel_request($1, $2)', [made.request_id, 'nope']),
        /not_found/,
      );
      const cancelled = (await asUser(as, buyer, 'select public.buyer_cancel_request($1, $2) as res', [made.request_id, 'Changed plans'])).rows[0].res;
      assert.equal(cancelled.status, 'cancelled');

      const row = (await admin.query('select lifecycle::text as l from public.requests where id = $1', [made.request_id])).rows[0];
      assert.equal(row.l, 'CANCELLED');
      await assert.rejects(
        () => admin.query("update public.requests set lifecycle = 'MATCHING' where id = $1", [made.request_id]),
        /invalid_transition/,
      );

      const again = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug, { items: [{ serviceSlug: 's1', quantity: 1 }] }),
      });
      assert.notEqual(again.request_id, made.request_id, 'a cancelled request is not deduped against');
      assert.equal(again.deduped, false);
    },
  },
  {
    name: 'events are append-only, and no event can hold a phone, email, contact or address',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-events-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 events') as r");
      const identity = await newIdentity(admin);
      const made = await createAs(as, { channel: 'whatsapp', identity, payload: base(slug) });

      await assert.rejects(
        () => admin.query("update public.request_events set kind = 'nudge' where request_id = $1", [made.request_id]),
        /request_events_append_only/,
      );

      for (const data of [{ phone: '+2348000000000' }, { email: 'a@b.test' }, { contact: 'x' }, { address: 'Lekki' }]) {
        await assert.rejects(
          () =>
            admin.query(
              "insert into public.request_events (request_id, kind, actor, result, channel, data) values ($1, 'admin_action', null, 'done', 'admin', $2::jsonb)",
              [made.request_id, JSON.stringify(data)],
            ),
          /request_events_ids_only/,
          `refused: ${Object.keys(data)[0]}`,
        );
      }
      await admin.query(
        "insert into public.request_events (request_id, kind, actor, result, channel, data) values ($1, 'admin_action', null, 'done', 'admin', '{\"requestId\":\"x\"}'::jsonb)",
        [made.request_id],
      );
    },
  },
  {
    name: 'request items are readable only by the buyer who owns the request',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-rls-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 rls') as r");
      const buyer = await newBuyer(admin);
      const stranger = await newBuyer(admin);
      const made = await createAs(as, {
        channel: 'app',
        buyerUserId: buyer,
        payload: base(slug, { items: [{ serviceSlug: 's1', quantity: 1 }, { serviceSlug: 's2', quantity: 2 }] }),
      });

      const own = await asUser(as, buyer, 'select count(*)::int as n from public.request_items where request_id = $1', [made.request_id]);
      assert.equal(own.rows[0].n, 2);
      const other = await asUser(as, stranger, 'select count(*)::int as n from public.request_items where request_id = $1', [made.request_id]);
      assert.equal(other.rows[0].n, 0, 'a stranger sees no items');
      await assert.rejects(
        () => anon(as, 'select count(*) from public.request_items'),
        /permission denied/,
      );
      await assert.rejects(
        () => asUser(as, buyer, "insert into public.request_items (request_id, service_slug, quantity) values ($1, 'x', 1)", [made.request_id]),
        /permission denied/,
      );
    },
  },
  {
    name: 'timers: expire moves the request to EXPIRED, a stuck ask escalates to NEEDS_ADMIN, and both write events',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-timer-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 timer') as r");
      const identity = await linkedIdentity(admin, as);

      const expireAsk = await createAs(as, { channel: 'whatsapp', identity, payload: base(slug) });
      await admin.query(
        "update public.missions set expires_at = now() - interval '1 minute' where request_id = $1",
        [expireAsk.request_id],
      );
      const ran = (await svc(as, 'select public.request_run_timers(50) as r')).rows[0].r;
      assert.ok(ran.expired >= 1, 'at least one mission expired');
      const expired = (
        await admin.query('select lifecycle::text as l from public.requests where id = $1', [expireAsk.request_id])
      ).rows[0].l;
      assert.equal(expired, 'EXPIRED');
      const expiredEvent = await admin.query(
        "select count(*)::int as n from public.request_events where request_id = $1 and kind = 'expired'",
        [expireAsk.request_id],
      );
      assert.equal(expiredEvent.rows[0].n, 1);

      const stuckIdentity = await linkedIdentity(admin, as);
      const stuck = await createAs(as, {
        channel: 'whatsapp',
        identity: stuckIdentity,
        payload: base(slug, { budgetMaxMinor: 111100 }),
      });
      await admin.query(
        "update public.missions set state_entered_at = now() - interval '7 hours' where request_id = $1",
        [stuck.request_id],
      );
      const again = (await svc(as, 'select public.request_run_timers(50) as r')).rows[0].r;
      assert.ok(again.escalated >= 1, 'a stuck ask escalates');
      const life = (
        await admin.query('select lifecycle::text as l from public.requests where id = $1', [stuck.request_id])
      ).rows[0].l;
      assert.equal(life, 'NEEDS_ADMIN');
    },
  },
  {
    name: 'edit is allowed before quotes and refused after; cancel after quotes withdraws them',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-edit-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 edit') as r");
      const buyer = await newBuyer(admin);
      const vendor = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [vendor, `${vendor}@v.test`]);
      await admin.query(
        `insert into public.profiles (id, display_name, phone_e164) values ($1, 'V', '+2348099000001')
         on conflict (id) do nothing`,
        [vendor],
      );
      const vp = (
        await admin.query(
          `insert into public.vendor_profiles
             (user_id, entity_type, display_name, legal_name, date_of_birth, home_address, category_slugs, area_slugs, weekly_hours)
           values ($1, 'individual', 'V', 'V Legal', '1990-01-01', 'Lekki', array['plumbing'], array['lekki'],
                   '[]'::jsonb)
           returning id`,
          [vendor],
        )
      ).rows[0].id;

      const made = await createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug) });
      await asUser(as, buyer, 'select public.buyer_edit_request($1, $2::jsonb)', [
        made.request_id,
        JSON.stringify({ notes: 'Please call before arriving', budgetMaxMinor: 800000 }),
      ]);
      const notes = (
        await admin.query(`select need_payload->>'notes' as n, budget_max_minor from public.requests where id = $1`, [
          made.request_id,
        ])
      ).rows[0];
      assert.equal(notes.n, 'Please call before arriving');
      assert.equal(notes.budget_max_minor, 800000);

      await admin.query(
        `insert into public.offers (mission_id, vendor_profile_id, vendor_user_id, amount_minor, message)
         values ($1, $2, $3, 500000, 'Quote')`,
        [made.mission_id, vp, vendor],
      );
      await assert.rejects(
        () =>
          asUser(as, buyer, 'select public.buyer_edit_request($1, $2::jsonb)', [
            made.request_id,
            JSON.stringify({ notes: 'too late' }),
          ]),
        /edit_after_quotes/,
      );

      const cancelled = (
        await asUser(as, buyer, 'select public.buyer_cancel_request($1, $2) as res', [made.request_id, 'Changed mind'])
      ).rows[0].res;
      assert.equal(cancelled.had_quotes, true);
      const offer = await admin.query('select status::text as s from public.offers where mission_id = $1', [
        made.mission_id,
      ]);
      assert.equal(offer.rows[0].s, 'declined');
      const cancelledEvent = await admin.query(
        "select count(*)::int as n from public.request_events where request_id = $1 and kind = 'cancelled'",
        [made.request_id],
      );
      assert.equal(cancelledEvent.rows[0].n, 1);
    },
  },
  {
    name: 'claiming a WhatsApp ask moves buyer_key to the user and keeps idempotency under the new key',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-claim-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 claim') as r");
      const identity = await newIdentity(admin);
      const made = await createAs(as, {
        channel: 'whatsapp',
        identity,
        payload: base(slug),
        key: `claim-key-${tag}`,
      });
      const before = (
        await admin.query('select buyer_key from public.requests where id = $1', [made.request_id])
      ).rows[0].buyer_key;
      assert.equal(before, `wa:${identity.identityId}`);

      const userId = await newBuyer(admin);
      await admin.query('update public.requests set buyer_user_id = $1 where id = $2', [userId, made.request_id]);
      const after = (
        await admin.query('select buyer_key, buyer_user_id from public.requests where id = $1', [made.request_id])
      ).rows[0];
      assert.equal(after.buyer_key, `user:${userId}`);
      assert.equal(after.buyer_user_id, userId);

      const idem = await admin.query(
        'select buyer_key from public.request_idempotency where request_id = $1',
        [made.request_id],
      );
      assert.equal(idem.rows[0].buyer_key, `user:${userId}`);
    },
  },
  {
    name: 'plan entitlement blocks a signed-in buyer who has used the monthly free limit',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const tag = randomUUID().slice(0, 6);
      const slug = `p81-plan-${tag}`;
      await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc(slug))]);
      await call(as, ops, "select public.admin_catalog_publish('p81 plan') as r");

      const planId = `plan_p81_${tag}`;
      await admin.query(`insert into public.plans (id, slug, audience, name) values ($1, $2, 'buyer', 'Cap')`, [
        planId,
        `cap-${tag}`,
      ]);
      await admin.query(
        `insert into public.plan_versions (plan_id, version, price_minor, period_days, limits)
         values ($1, 1, 0, 30, '{"requestsPerMonth":2}'::jsonb)`,
        [planId],
      );

      const buyer = await newBuyer(admin);
      await admin.query(
        `insert into public.subscriptions (user_id, plan_id, version, starts_at, ends_at, status)
         values ($1, $2, 1, now() - interval '1 day', now() + interval '30 days', 'active')`,
        [buyer, planId],
      );
      await createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug, { budgetMaxMinor: 100 }) });
      await createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug, { budgetMaxMinor: 200 }) });
      await assert.rejects(
        () => createAs(as, { channel: 'app', buyerUserId: buyer, payload: base(slug, { budgetMaxMinor: 300 }) }),
        /plan_limit_reached/,
      );
    },
  },
  {
    name: 'the TypeScript lifecycle module and the database agree on the states, the moves, and the mission mapping',
    async run({ admin }) {
      const source = readLifecycleSource();

      const statesBlock = source.slice(
        source.indexOf('export const REQUEST_LIFECYCLE_STATES'),
        source.indexOf('] as const', source.indexOf('export const REQUEST_LIFECYCLE_STATES')),
      );
      const tsStates = quoted(statesBlock).sort();
      const sqlStates = (await admin.query('select unnest(enum_range(null::public.request_lifecycle))::text as s')).rows
        .map((r) => r.s)
        .sort();
      assert.deepEqual(tsStates, sqlStates, 'the same states');

      const transitionsStart = source.indexOf('export const REQUEST_LIFECYCLE_TRANSITIONS');
      const transitionsBody = source.slice(
        source.indexOf('= {', transitionsStart),
        source.indexOf('\n};', transitionsStart),
      );
      const tsPairs = [];
      for (const m of transitionsBody.matchAll(/([A-Z_]+):\s*\[([^\]]*)\]/g)) {
        for (const target of quoted(m[2])) tsPairs.push(`${m[1]}>${target}`);
      }
      const sqlPairs = (await admin.query('select from_state::text as f, to_state::text as t from public.request_lifecycle_transitions'))
        .rows.map((r) => `${r.f}>${r.t}`);
      assert.ok(tsPairs.length > 0, 'the TypeScript table was read');
      assert.deepEqual([...tsPairs].sort(), [...sqlPairs].sort(), 'the same allowed moves');

      const mappingStart = source.indexOf('const MISSION_TO_LIFECYCLE');
      const mappingBody = source.slice(source.indexOf('= {', mappingStart), source.indexOf('\n};', mappingStart));
      const tsMap = Object.fromEntries([...mappingBody.matchAll(/([A-Z_]+):\s*'([A-Z_]+)'/g)].map((m) => [m[1], m[2]]));
      const sqlMap = Object.fromEntries(
        (
          await admin.query(
            'select s::text as m, public.request_lifecycle_from_mission(s)::text as l from unnest(enum_range(null::public.mission_status)) as s',
          )
        ).rows.map((r) => [r.m, r.l]),
      );
      assert.deepEqual(tsMap, sqlMap, 'the same mission to lifecycle mapping');
    },
  },
];
