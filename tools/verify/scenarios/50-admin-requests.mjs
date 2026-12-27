import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdmin, createVendor, run, setLocked } from '../helpers.mjs';

export const title = 'Admin request management: queue, detail, actions, numbers, funnel, who may call what';

const here = dirname(fileURLToPath(import.meta.url));
const redaction = JSON.parse(
  readFileSync(join(here, '..', '..', '..', 'packages', 'db', 'src', 'request-redaction.fixture.json'), 'utf8'),
);

const NOT_ALLOWED = /not_authorised/;
const DENIED = /permission denied|not_authorised|row-level security/;
const HOUR = 3_600_000;
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();

// ---------------------------------------------------------------------------
// Setup: five callers and a small pool of vendors.
// ---------------------------------------------------------------------------
export async function setup(ctx) {
  const { admin } = ctx;
  const superAdmin = await createAdmin(admin, 'admin_super');
  const ops = await createAdmin(admin, 'admin_operations');
  const support = await createAdmin(admin, 'admin_support');
  const readOnly = await createAdmin(admin, 'admin_readonly');
  const strangerId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [strangerId, `${strangerId}@plain.test`]);

  const vendor = async (name, tiers) => {
    const v = await createVendor(admin, ctx.as, { status: 'approved' });
    await setLocked(
      admin,
      'update public.vendor_profiles set display_name = $1, verification_tiers = $2::public.vendor_verification_tier[] where id = $3',
      [name, tiers, v.profileId],
    );
    return v;
  };
  const v1 = await vendor('Ada Plumbing', ['phone', 'id']);
  const v2 = await vendor('Bola Pipes', ['phone', 'id']);
  const v3 = await vendor('Chidi Fix', ['phone', 'id']);
  const phoneOnly = await vendor('Dayo Phone Only', ['phone']);
  const draft = await createVendor(admin, ctx.as, { status: 'draft' });

  // The runner hands teardown only what setup returns, so the connection goes back too.
  return { admin, superAdmin, ops, support, readOnly, stranger: { userId: strangerId }, v1, v2, v3, phoneOnly, draft };
}

export async function teardown({ admin }) {
  await admin.query(
    `insert into public.app_settings (key, value) values ('requests.leads_live', '{"enabled": false}'::jsonb)
     on conflict (key) do update set value = excluded.value`,
  );
  await admin.query("delete from public.subscriptions where plan_id = 'plan_verify_74'");
  await admin.query("delete from public.plans where id = 'plan_verify_74'");
}

// ---------------------------------------------------------------------------
// Seeding and calling helpers
// ---------------------------------------------------------------------------
let phoneCounter = 1000;
async function createBuyer(admin, phone) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@buyer.test`]);
  const number = phone === undefined ? `+23480${String(++phoneCounter).padStart(4, '0')}${randomDigits(4)}` : phone;
  if (number) await admin.query('update public.profiles set phone_e164 = $2 where id = $1', [userId, number]);
  return { userId, phone: number };
}
const randomDigits = (n) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, '0');

async function createIdentity(admin, phone) {
  const { rows } = await admin.query(
    'insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id',
    [phone, randomUUID()],
  );
  return rows[0].id;
}

const DEFAULT_NEED = { typeSlug: 'repair', items: [{ serviceSlug: 'leak-repair' }], summary: 'Fix a leak' };

async function seedRequest(admin, buyer, o = {}) {
  const {
    category = 'plumbing',
    area = 'lekki',
    status = 'active',
    mission = 'OUTREACH',
    source = 'web',
    need = DEFAULT_NEED,
    createdAt = null,
    enteredAt = null,
    topN = 4,
    matched = 0,
    ref = null,
    waBuyerId = null,
    identityId = null,
    catalogVersionId = null,
  } = o;
  const { rows } = await admin.query(
    `insert into public.requests
       (buyer_user_id, category_slug, area_slug, need_payload, status, request_source, request_ref,
        whatsapp_buyer_id, whatsapp_identity_id, catalog_version_id, created_at)
     values ($1, $2, $3, $4::jsonb, $5::public.request_status, $6, $7, $8, $9, $10,
        coalesce($11::timestamptz, timezone('utc', now())))
     returning id`,
    [buyer?.userId ?? null, category, area, JSON.stringify(need), status, source, ref, waBuyerId, identityId, catalogVersionId, createdAt],
  );
  const requestId = rows[0].id;
  let missionId = null;
  if (mission) {
    const m = await admin.query(
      `insert into public.missions (request_id, status, top_n, matched_count, state_entered_at)
       values ($1, $2::public.mission_status, $3, $4, coalesce($5::timestamptz, timezone('utc', now())))
       returning id`,
      [requestId, mission, topN, matched, enteredAt],
    );
    missionId = m.rows[0].id;
  }
  return { requestId, missionId, buyer };
}

const addCandidate = (admin, missionId, v, o = {}) =>
  admin.query(
    `insert into public.mission_candidates
       (mission_id, vendor_profile_id, vendor_user_id, status, match_score, contacted_at, nudged_at, responded_at)
     values ($1, $2, $3, $4::public.mission_candidate_status, $5, $6, $7, $8)`,
    [missionId, v.profileId, v.userId, o.status ?? 'selected', o.score ?? null, o.contacted ?? null, o.nudged ?? null, o.responded ?? null],
  );

async function addOffer(admin, missionId, v, o = {}) {
  const { rows } = await admin.query(
    `insert into public.offers (mission_id, vendor_profile_id, vendor_user_id, amount_minor, created_at)
     values ($1, $2, $3, $4, coalesce($5::timestamptz, timezone('utc', now()))) returning id`,
    [missionId, v.profileId, v.userId, o.amount ?? 4500000, o.at ?? null],
  );
  return rows[0].id;
}

async function addBooking(admin, seed, v, offerId, status) {
  const { rows } = await admin.query(
    `insert into public.bookings (mission_id, offer_id, buyer_user_id, vendor_profile_id, vendor_user_id, status, total_minor)
     values ($1, $2, $3, $4, $5, $6::public.booking_status, 4500000) returning id`,
    [seed.missionId, offerId, seed.buyer.userId, v.profileId, v.userId, status],
  );
  return rows[0].id;
}

async function addInspection(admin, o = {}) {
  const { rows } = await admin.query(
    `insert into public.inspection_bookings
       (request_id, buyer_user_id, vendor_profile_id, service_slug, state, fee_minor, check_in_code, warranty_remedy, quote, created_at)
     values ($1, $2, $3, 'leak-repair', $4, 500000, $5, $6, $7::jsonb, coalesce($8::timestamptz, timezone('utc', now())))
     returning id`,
    [
      o.requestId ?? null,
      o.buyerId ?? null,
      o.vendor?.profileId ?? null,
      o.state ?? 'INSPECTION_REQUESTED',
      o.code ?? null,
      o.remedy ?? null,
      o.quote ? JSON.stringify(o.quote) : null,
      o.createdAt ?? null,
    ],
  );
  return rows[0].id;
}

const addInspectionEvent = (admin, bookingId, toState) =>
  admin.query(
    `insert into public.inspection_events (booking_id, event_id, event_type, from_state, to_state)
     values ($1, $2, 'transition', null, $3)`,
    [bookingId, `seed:${toState}`, toState],
  );

async function addLead(admin, seed, v, identityId, status = 'sent') {
  await admin.query(
    `insert into public.vendor_leads (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status)
     values ($1, $2, $3, $4, $5, $6)`,
    [seed.missionId, seed.requestId, v.profileId, identityId, `LD-${randomUUID().slice(0, 8)}`, status],
  );
}

const setLive = (admin, on) =>
  admin.query(
    `insert into public.app_settings (key, value)
     values ('requests.leads_live', jsonb_build_object('enabled', $1::boolean))
     on conflict (key) do update set value = excluded.value`,
    [on],
  );

const call = (as, who, name, args) =>
  run(as, who, `select public.${name}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args).then((x) => x.rows[0].r);

const list = (as, who, o = {}) => {
  const keys = Object.keys(o);
  const named = keys.map((k, i) => `p_${k} := $${i + 1}`).join(', ');
  return run(as, who, `select * from public.admin_list_requests(${named})`, keys.map((k) => o[k])).then((r) => r.rows);
};

const detail = (as, who, id) => call(as, who, 'admin_get_request', [id]);

const eventsOf = (admin, requestId, kind) =>
  admin
    .query('select * from public.request_events where request_id = $1 and kind = $2 order by created_at', [requestId, kind])
    .then((r) => r.rows);
const auditsOf = (admin, requestId, kind) =>
  admin
    .query('select * from public.audit_log where record_id = $1 and action = $2', [requestId, `request_${kind}`])
    .then((r) => r.rows);
const allEvents = (admin, requestId) =>
  admin.query('select count(*)::int as n from public.request_events where request_id = $1', [requestId]).then((r) => r.rows[0].n);
const notesFor = (admin, userId, type) =>
  admin
    .query('select * from public.notifications where user_id = $1 and event_type = $2 order by created_at', [userId, type])
    .then((r) => r.rows);
/**
 * Test-only: move an event back in time. request_events is append-only, so the trigger blocks this.
 * Replication role 'replica' skips triggers for this one statement; production has no such path.
 */
const ageEvents = async (admin, requestId) => {
  await admin.query('set session_replication_role = replica');
  try {
    await admin.query(
      "update public.request_events set created_at = created_at - interval '2 hours' where request_id = $1",
      [requestId],
    );
  } finally {
    await admin.query('set session_replication_role = origin');
  }
};

const ids = (rows) => rows.map((r) => r.id).sort();
const sameRequests = (rows, ...seeds) =>
  assert.deepEqual(ids(rows), seeds.map((s) => s.requestId).sort());

const candidateStatuses = (admin, missionId) =>
  admin
    .query(
      `select vp.display_name as name, c.status::text as status, c.nudged_at
       from public.mission_candidates c join public.vendor_profiles vp on vp.id = c.vendor_profile_id
       where c.mission_id = $1 order by vp.display_name`,
      [missionId],
    )
    .then((r) => r.rows);

const recorded = async (admin, requestId, kind, result) => {
  const ev = await eventsOf(admin, requestId, kind);
  const au = await auditsOf(admin, requestId, kind);
  assert.equal(ev.length, 1, `one ${kind} event`);
  assert.equal(au.length, 1, `one ${kind} audit row`);
  assert.equal(ev[0].result, result);
  assert.equal(au[0].payload.result, result);
  return { event: ev[0], audit: au[0] };
};

// ---------------------------------------------------------------------------
export const tests = [
  // --- Shared rules -------------------------------------------------------------
  {
    name: 'the contact-hiding text rule matches the shared fixture the app tests read',
    async run({ admin }) {
      for (const [input, expected] of redaction) {
        const { rows } = await admin.query('select public.redact_contact_text($1) as t', [input]);
        assert.equal(rows[0].t, expected, `"${input}"`);
      }
      const { rows } = await admin.query('select public.redact_contact_json($1::jsonb) as j', [
        JSON.stringify({ a: 'mail me at ade@example.com', n: 123456789012, list: ['call 0803 123 4567', 'ok'], deep: { x: 'fine', y: null } }),
      ]);
      assert.deepEqual(rows[0].j, {
        a: 'mail me at [email hidden]',
        n: 123456789012,
        list: ['call [number hidden]', 'ok'],
        deep: { x: 'fine', y: null },
      });
    },
  },
  {
    name: 'the inspection step ranks are the ones the app uses',
    async run({ admin }) {
      const expected = {
        INSPECTION_REQUESTED: 1,
        ACCEPTED: 2,
        SCHEDULED: 3,
        FEE_PAID: 4,
        ARRIVED: 5,
        QUOTE_SUBMITTED: 6,
        QUOTE_APPROVED: 7,
        JOB_PAID: 8,
        IN_PROGRESS: 9,
        COMPLETED: 10,
        WARRANTY: 11,
        CLOSED: 10,
        DECLINED: 0,
        CANCELLED: 0,
        EXPIRED: 0,
        VENDOR_NO_SHOW: 0,
        BUYER_NO_SHOW: 0,
      };
      for (const [state, rank] of Object.entries(expected)) {
        const { rows } = await admin.query('select public.inspection_state_rank($1) as r', [state]);
        assert.equal(rows[0].r, rank, state);
      }
    },
  },
  {
    name: 'leads are not live by default, and the plan cap falls back to 4',
    async run({ admin }) {
      const { rows } = await admin.query('select public.requests_leads_live() as live, public.request_vendor_cap($1) as cap', [randomUUID()]);
      assert.equal(rows[0].live, false);
      assert.equal(rows[0].cap, 4);
    },
  },

  // --- Who may call what ----------------------------------------------------------
  {
    name: 'the queue, the detail, the numbers and the funnel refuse anyone who is not an admin',
    async run({ admin, as, stranger }) {
      const seed = await seedRequest(admin, await createBuyer(admin));
      await assert.rejects(list(as, stranger), NOT_ALLOWED);
      await assert.rejects(detail(as, stranger, seed.requestId), NOT_ALLOWED);
      await assert.rejects(call(as, stranger, 'admin_ops_summary', [24]), NOT_ALLOWED);
      await assert.rejects(call(as, stranger, 'admin_inspection_funnel', [null, null]), NOT_ALLOWED);
      for (const sql of [
        'select * from public.admin_list_requests()',
        'select public.admin_get_request($1)',
        'select public.admin_ops_summary(24)',
        'select public.admin_inspection_funnel(null, null)',
      ]) {
        await assert.rejects(
          as({ role: 'anon' }, (c) => c.query(sql, sql.includes('$1') ? [seed.requestId] : [])),
          DENIED,
          sql,
        );
      }
    },
  },
  {
    name: 'all four admin roles can read the queue, the detail, the numbers and the funnel',
    async run({ admin, as, superAdmin, ops, support, readOnly }) {
      const category = `cat-${randomUUID().slice(0, 8)}`;
      const seed = await seedRequest(admin, await createBuyer(admin), { category });
      for (const who of [superAdmin, ops, support, readOnly]) {
        sameRequests(await list(as, who, { category }), seed);
        assert.equal((await detail(as, who, seed.requestId)).id, seed.requestId);
        assert.equal(typeof (await call(as, who, 'admin_ops_summary', [24])).requests_today, 'number');
        assert.equal(typeof (await call(as, who, 'admin_inspection_funnel', [null, null])).requests, 'number');
      }
    },
  },
  {
    name: 'the new table, the view and the helper functions are closed to signed-in people and anon',
    async run({ admin, as, ops, support }) {
      const seed = await seedRequest(admin, await createBuyer(admin));
      for (const who of [ops, support]) {
        for (const sql of [
          'select * from public.request_events',
          'select * from public.request_overview',
          "select public.redact_contact_text('x')",
          "select public.redact_contact_json('{}'::jsonb)",
          "select public.inspection_state_rank('ACCEPTED')",
          'select public.requests_leads_live()',
          'select public.request_vendor_cap(null)',
          "select public.request_admin_reason('abcdef', true)",
          `select public.request_admin_record('${seed.requestId}', 'nudge', 'done', '', '{}'::jsonb)`,
        ]) {
          await assert.rejects(run(as, who, sql), DENIED, sql);
        }
      }
      await assert.rejects(as({ role: 'anon' }, (c) => c.query('select * from public.request_events')), DENIED);
      const own = await as({ role: 'service_role' }, (c) => c.query('select count(*)::int as n from public.request_events'));
      assert.equal(typeof own.rows[0].n, 'number');
    },
  },

  // --- The queue ---------------------------------------------------------------------
  {
    name: 'queue: every column for an in-app request, with the buyer as the last four digits only',
    async run({ admin, as, ops, v1 }) {
      const category = `cat-${randomUUID().slice(0, 8)}`;
      const buyer = await createBuyer(admin, '+2348031234567');
      const seed = await seedRequest(admin, buyer, {
        category,
        need: { typeSlug: 'repair', items: [{ serviceSlug: 'tap-fit' }, { serviceSlug: 'leak-repair' }, { serviceSlug: 'tap-fit' }], summary: 'x' },
      });
      await addOffer(admin, seed.missionId, v1);
      await addInspection(admin, { requestId: seed.requestId, state: 'FEE_PAID' });
      const [row, ...rest] = await list(as, ops, { category });
      assert.equal(rest.length, 0);
      assert.equal(row.id, seed.requestId);
      assert.match(row.reference, /^ASK-[0-9A-F]{8}$/);
      assert.equal(row.source, 'web');
      assert.equal(row.category_slug, category);
      assert.equal(row.type_slug, 'repair');
      assert.deepEqual(row.service_slugs, ['leak-repair', 'tap-fit']);
      assert.equal(row.area_slug, 'lekki');
      assert.equal(row.status, 'outreach');
      assert.ok(row.created_at instanceof Date);
      assert.ok(row.last_activity_at instanceof Date);
      assert.equal(row.quotes, 1);
      assert.equal(row.inspection_state, 'FEE_PAID');
      assert.equal(row.buyer_last4, '4567');
      const text = JSON.stringify(row);
      assert.ok(!text.includes('8031234567'), 'no phone number in the row');
      assert.ok(!text.includes(buyer.userId), 'no buyer id in the row');
    },
  },
  {
    name: 'queue: a WhatsApp request keeps its own reference and shows the last four of the identity',
    async run({ admin, as, ops }) {
      const category = `cat-${randomUUID().slice(0, 8)}`;
      const identityId = await createIdentity(admin, '+2348099869876');
      const wb = await admin.query(
        "insert into public.whatsapp_buyers (whatsapp_identity_id, display_name) values ($1, 'Wa Buyer') returning id",
        [identityId],
      );
      const ref = `WA-${randomUUID().slice(0, 6).toUpperCase()}`;
      const seed = await seedRequest(admin, null, { category, source: 'whatsapp', ref, waBuyerId: wb.rows[0].id, identityId });
      const [row] = await list(as, ops, { category, source: 'whatsapp' });
      assert.equal(row.id, seed.requestId);
      assert.equal(row.reference, ref);
      assert.equal(row.source, 'whatsapp');
      assert.equal(row.buyer_last4, '9876');
      assert.ok(!JSON.stringify(row).includes('8099869876'));
    },
  },
  {
    name: 'queue filters: status, source, area, date range (Lagos days), has quotes, and unknown values',
    async run({ admin, as, ops, v1 }) {
      const category = `cat-${randomUUID().slice(0, 8)}`;
      const buyer = await createBuyer(admin);
      const outreach = await seedRequest(admin, buyer, { category, createdAt: '2026-01-10T12:00:00Z' });
      const collecting = await seedRequest(admin, buyer, { category, createdAt: '2026-02-10T12:00:00Z', mission: 'COLLECTING' });
      await addOffer(admin, collecting.missionId, v1);
      const waCancelled = await seedRequestWhatsapp(admin, {
        category,
        createdAt: '2026-03-10T12:00:00Z',
        status: 'cancelled',
        mission: 'CANCELLED',
        area: 'ajah',
      });
      const unmet = await seedRequest(admin, buyer, { category, createdAt: '2026-04-10T12:00:00Z', status: 'closed', mission: 'EXPIRED' });
      await admin.query(
        "insert into public.unmet_demand (request_id, mission_id, category_slug, area_slug, matched_count, required_count) values ($1, $2, $3, 'lekki', 0, 4)",
        [unmet.requestId, unmet.missionId, category],
      );
      const awaiting = await seedRequest(admin, buyer, { category, createdAt: '2026-05-10T12:00:00Z', mission: 'AWAITING_USER' });
      await addOffer(admin, awaiting.missionId, v1);
      // 23:30 UTC on 28 Feb is 00:30 on 1 Mar in Lagos.
      const edge = await seedRequest(admin, buyer, { category, createdAt: '2026-02-28T23:30:00Z', mission: 'DRAFT', status: 'draft' });

      sameRequests(await list(as, ops, { category }), outreach, collecting, waCancelled, unmet, awaiting, edge);
      sameRequests(await list(as, ops, { category, status: 'outreach' }), outreach);
      sameRequests(await list(as, ops, { category, status: 'collecting' }), collecting);
      sameRequests(await list(as, ops, { category, status: 'cancelled' }), waCancelled);
      sameRequests(await list(as, ops, { category, status: 'unmet' }), unmet);
      sameRequests(await list(as, ops, { category, status: 'awaiting_user' }), awaiting);
      sameRequests(await list(as, ops, { category, status: 'draft' }), edge);
      sameRequests(await list(as, ops, { category, status: 'all' }), outreach, collecting, waCancelled, unmet, awaiting, edge);
      sameRequests(await list(as, ops, { category, source: 'whatsapp' }), waCancelled);
      sameRequests(await list(as, ops, { category, source: 'web' }), outreach, collecting, unmet, awaiting, edge);
      sameRequests(await list(as, ops, { category, area: 'ajah' }), waCancelled);
      sameRequests(await list(as, ops, { category, has_quotes: true }), collecting, awaiting);
      sameRequests(await list(as, ops, { category, has_quotes: false }), outreach, waCancelled, unmet, edge);
      sameRequests(await list(as, ops, { category, from: '2026-02-01', to: '2026-02-28' }), collecting);
      sameRequests(await list(as, ops, { category, from: '2026-03-01', to: '2026-03-01' }), edge);
      sameRequests(await list(as, ops, { category, to: '2026-01-31' }), outreach);
      sameRequests(await list(as, ops, { category, from: '2026-03-10' }), waCancelled, unmet, awaiting);
      assert.deepEqual(await list(as, ops, { category: `${category}-none` }), []);
      assert.deepEqual(await list(as, ops, { category, area: 'nowhere' }), []);
    },
  },
  {
    name: 'queue search: by reference (any case, part of it) and by the last four digits',
    async run({ admin, as, ops }) {
      const category = `cat-${randomUUID().slice(0, 8)}`;
      const a = await seedRequest(admin, await createBuyer(admin, '+2348035557001'), { category });
      const b = await seedRequest(admin, await createBuyer(admin, '+2348035557002'), { category });
      const [rowA] = (await list(as, ops, { category })).filter((r) => r.id === a.requestId);
      const part = rowA.reference.slice(3, 9).toLowerCase();
      sameRequests(await list(as, ops, { category, search: part }), a);
      sameRequests(await list(as, ops, { category, search: ` ${rowA.reference} ` }), a);
      sameRequests(await list(as, ops, { category, search: '7001' }), a);
      sameRequests(await list(as, ops, { category, search: '7002' }), b);
      assert.deepEqual(await list(as, ops, { category, search: 'ZZZZ' }), []);
      // Five digits is not a last-four search.
      assert.deepEqual(await list(as, ops, { category, search: '57001' }), []);
    },
  },
  {
    name: 'queue search: ASK-, WA- and older AA- codes are all found, and the request opened shows its code',
    async run({ admin, as, ops }) {
      const category = `cat-${randomUUID().slice(0, 8)}`;
      const buyer = await createBuyer(admin);
      for (const prefix of ['ASK', 'WA', 'AA']) {
        const code = `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
        const seed = await seedRequest(admin, buyer, { category, ref: code });
        for (const search of [code, code.toLowerCase()]) {
          const rows = await list(as, ops, { category, search });
          sameRequests(rows, seed);
          assert.equal(rows[0].reference, code);
        }
        assert.equal((await detail(as, ops, seed.requestId)).reference, code);
      }
    },
  },
  {
    name: 'queue sorting and pages: order, limit, offset and the total',
    async run({ admin, as, ops, v1, v2 }) {
      const category = `cat-${randomUUID().slice(0, 8)}`;
      const buyer = await createBuyer(admin);
      const seeds = [];
      for (let i = 1; i <= 5; i += 1) {
        seeds.push(await seedRequest(admin, buyer, { category, createdAt: `2026-06-0${i}T12:00:00Z` }));
      }
      await addOffer(admin, seeds[2].missionId, v1);
      await addOffer(admin, seeds[2].missionId, v2);
      await addOffer(admin, seeds[0].missionId, v1);

      const newest = await list(as, ops, { category });
      assert.deepEqual(newest.map((r) => r.id), [...seeds].reverse().map((s) => s.requestId));
      const oldest = await list(as, ops, { category, sort: 'created', dir: 'asc' });
      assert.deepEqual(oldest.map((r) => r.id), seeds.map((s) => s.requestId));
      const byQuotes = await list(as, ops, { category, sort: 'quotes', dir: 'desc' });
      assert.deepEqual(byQuotes.slice(0, 2).map((r) => r.quotes), [2, 1]);
      assert.equal(byQuotes[0].id, seeds[2].requestId);
      const byRef = await list(as, ops, { category, sort: 'reference', dir: 'asc' });
      const refs = byRef.map((r) => r.reference);
      assert.deepEqual(refs, [...refs].sort());
      const fallback = await list(as, ops, { category, sort: 'drop table', dir: 'sideways' });
      assert.equal(fallback.length, 5);

      const page = await list(as, ops, { category, limit: 2, offset: 2 });
      assert.deepEqual(page.map((r) => r.id), [seeds[2].requestId, seeds[1].requestId]);
      assert.equal(Number(page[0].total_count), 5);
      const last = await list(as, ops, { category, limit: 2, offset: 4 });
      assert.equal(last.length, 1);
      assert.equal(Number(last[0].total_count), 5);
      assert.equal((await list(as, ops, { category, limit: 1000 })).length, 5);
    },
  },
  {
    name: 'stuck: waiting on vendors with no answer for X hours, and nothing else',
    async run({ admin, as, ops, v1, v2 }) {
      const category = `cat-${randomUUID().slice(0, 8)}`;
      const buyer = await createBuyer(admin);
      // A: contacted 30 hours ago and nobody answered.
      const a = await seedRequest(admin, buyer, { category, enteredAt: ago(31) });
      await addCandidate(admin, a.missionId, v1, { status: 'contacted', contacted: ago(30) });
      // B: contacted 30 hours ago, one vendor answered half an hour ago.
      const b = await seedRequest(admin, buyer, { category, enteredAt: ago(31) });
      await addCandidate(admin, b.missionId, v1, { status: 'contacted', contacted: ago(30) });
      await addCandidate(admin, b.missionId, v2, { status: 'responded', contacted: ago(30), responded: ago(0.5) });
      // C: search began 30 hours ago, a quote came in 1 hour ago.
      const c = await seedRequest(admin, buyer, { category, enteredAt: ago(31) });
      await addOffer(admin, c.missionId, v1, { at: ago(0.5) });
      // D: search began 30 hours ago, nobody was contacted at all.
      const d = await seedRequest(admin, buyer, { category, enteredAt: ago(30) });
      // E: waiting on the buyer, not on vendors.
      const e = await seedRequest(admin, buyer, { category, enteredAt: ago(60), mission: 'AWAITING_USER' });
      // F: cancelled.
      const f = await seedRequest(admin, buyer, { category, enteredAt: ago(60), status: 'cancelled' });
      // G: contacted only 3 hours ago.
      const g = await seedRequest(admin, buyer, { category, enteredAt: ago(4), mission: 'COLLECTING' });
      await addCandidate(admin, g.missionId, v1, { status: 'contacted', contacted: ago(3) });

      const stuck = await list(as, ops, { category, stuck_only: true });
      sameRequests(stuck, a, d);
      const rowA = stuck.find((r) => r.id === a.requestId);
      assert.equal(rowA.is_stuck, true);
      assert.ok(rowA.waiting_hours >= 30 && rowA.waiting_hours <= 31, `A waiting ${rowA.waiting_hours}`);

      const all = await list(as, ops, { category });
      const flag = (s) => all.find((r) => r.id === s.requestId);
      assert.equal(flag(b).is_stuck, false);
      assert.ok(flag(b).waiting_hours <= 3, 'B waits from the answer');
      assert.equal(flag(c).is_stuck, false);
      assert.equal(flag(e).is_stuck, false);
      assert.equal(flag(e).waiting_hours, null);
      assert.equal(flag(f).is_stuck, false);
      assert.equal(flag(g).is_stuck, false);

      sameRequests(await list(as, ops, { category, stuck_only: true, stuck_hours: 48 }));
      sameRequests(await list(as, ops, { category, stuck_only: true, stuck_hours: 2 }), a, d, g);
      // Hours are kept between 1 and 720.
      sameRequests(await list(as, ops, { category, stuck_only: true, stuck_hours: 0 }), a, d, g);
      sameRequests(await list(as, ops, { category, stuck_only: true, stuck_hours: 100000 }));
    },
  },

  // --- The detail ---------------------------------------------------------------------
  {
    name: 'detail: every section, contact details hidden, the check-in code never returned',
    async run({ admin, as, support, v1, v2 }) {
      const buyer = await createBuyer(admin, '+2348031230099');
      const catalog = await admin.query(
        "insert into public.catalog_versions (version_number, snapshot) values ($1, '{}'::jsonb) returning id",
        [9000 + Math.floor(Math.random() * 900)],
      );
      const seed = await seedRequest(admin, buyer, {
        catalogVersionId: catalog.rows[0].id,
        need: {
          typeSlug: 'repair',
          items: [{ serviceSlug: 'leak-repair', note: 'Ring me on 0803 123 4567' }],
          summary: 'Leak at flat 4, call 0803 123 4567 or ade@example.com',
          budgetMaxMinor: 5000000,
          catalogVersion: 7,
        },
        topN: 3,
        matched: 2,
      });
      await addCandidate(admin, seed.missionId, v1, { status: 'responded', score: 0.8123, contacted: ago(5), responded: ago(4) });
      await addCandidate(admin, seed.missionId, v2, { status: 'contacted', score: 0.61, contacted: ago(5) });
      const offerId = await addOffer(admin, seed.missionId, v1, { amount: 4500000, at: ago(4) });
      const identityId = await createIdentity(admin, `+23480${randomDigits(8)}`);
      await addLead(admin, seed, v1, identityId, 'quoted');
      const inspectionId = await addInspection(admin, {
        requestId: seed.requestId,
        buyerId: buyer.userId,
        vendor: v1,
        state: 'WARRANTY',
        code: '4821',
        remedy: 'Redo the seal. Call 0803 123 4567.',
        quote: { totalMinor: 1200000 },
      });
      await addInspectionEvent(admin, inspectionId, 'FEE_PAID');
      await addBooking(admin, seed, v1, offerId, 'paid');

      const d = await detail(as, support, seed.requestId);
      const text = JSON.stringify(d);
      assert.ok(!text.includes('4821'), 'check-in code not returned');
      assert.ok(!text.includes('0803 123 4567') && !text.includes('ade@example.com'), 'contact details hidden');
      assert.ok(!text.includes('8031230099'), 'buyer phone not returned');
      assert.ok(!text.includes(buyer.userId), 'buyer id not returned');
      assert.equal(d.buyer_last4, '0099');
      assert.equal(d.need.summary, 'Leak at flat 4, call [number hidden] or [email hidden]');
      assert.equal(d.need.items[0].note, 'Ring me on [number hidden]');
      assert.equal(d.need.budgetMaxMinor, 5000000);
      assert.equal(d.catalog_version.id, catalog.rows[0].id);
      assert.equal(d.catalog_version_in_request, '7');
      assert.equal(d.mission.top_n, 3);
      assert.equal(d.mission.matched_count, 2);
      assert.equal(d.currency, 'NGN');
      assert.equal(d.can_message_in_app, true);
      assert.equal(d.desk_thread_id, null);
      assert.equal(d.leads_live, false);
      assert.equal(d.vendor_cap, 4);

      assert.deepEqual(d.candidates.map((x) => x.vendor_name), ['Ada Plumbing', 'Bola Pipes']);
      assert.equal(Number(d.candidates[0].match_score), 0.8123);
      assert.equal(d.leads.length, 1);
      assert.equal(d.leads[0].status, 'quoted');
      assert.equal(d.quote_list.length, 1);
      assert.equal(d.quote_list[0].amount_minor, 4500000);
      assert.equal(d.quote_list[0].currency, 'NGN');
      assert.equal(d.inspections.length, 1);
      assert.equal(d.inspections[0].fee_minor, 500000);
      assert.equal(d.inspections[0].fee_paid, true);
      assert.equal(d.inspections[0].job_paid, true);
      assert.equal(d.inspections[0].quote_total_minor, 1200000);
      assert.equal(d.inspections[0].can_reassign, false);
      assert.equal(d.bookings.length, 1);
      assert.equal(d.bookings[0].status, 'paid');
      assert.equal(d.claims.length, 1);
      assert.equal(d.claims[0].remedy, 'Redo the seal. Call [number hidden].');
      const kinds = d.timeline.map((t) => t.kind);
      for (const kind of ['request_created', 'vendor_contacted', 'vendor_responded', 'quote_received', 'lead_created', 'inspection_fee_paid', 'booking_created']) {
        assert.ok(kinds.includes(kind), `timeline has ${kind}`);
      }
      const times = d.timeline.map((t) => Date.parse(t.at));
      assert.deepEqual(times, [...times].sort((x, y) => x - y), 'timeline is in order');
    },
  },
  {
    name: 'detail: a WhatsApp request points to its desk thread and cannot be messaged in the app',
    async run({ admin, as, ops }) {
      const identityId = await createIdentity(admin, `+23480${randomDigits(8)}`);
      const wb = await admin.query("insert into public.whatsapp_buyers (whatsapp_identity_id) values ($1) returning id", [identityId]);
      const thread = await admin.query(
        "insert into public.threads (request_id, whatsapp_identity_id, channel) values ('wa-1', $1, 'whatsapp') returning id",
        [identityId],
      );
      const seed = await seedRequest(admin, null, { source: 'whatsapp', ref: `WA-${randomUUID().slice(0, 6)}`, waBuyerId: wb.rows[0].id, identityId });
      const d = await detail(as, ops, seed.requestId);
      assert.equal(d.desk_thread_id, thread.rows[0].id);
      assert.equal(d.can_message_in_app, false);
    },
  },
  {
    name: 'detail: a request with no search yet, and an unknown id',
    async run({ admin, as, ops }) {
      const seed = await seedRequest(admin, await createBuyer(admin), { status: 'draft', mission: null });
      const d = await detail(as, ops, seed.requestId);
      assert.equal(d.mission, null);
      assert.equal(d.status, 'draft');
      for (const key of ['candidates', 'leads', 'quote_list', 'inspections', 'bookings', 'claims', 'actions']) {
        assert.deepEqual(d[key], [], key);
      }
      assert.equal(d.timeline.length, 1);
      await assert.rejects(detail(as, ops, randomUUID()), /no_request/);
    },
  },

  // --- Nudge --------------------------------------------------------------------------
  {
    name: 'nudge: not live yet only records it, is rate limited, and nudges for real once leads are live',
    async run({ admin, as, ops, support, readOnly, stranger, v1, v2, v3 }) {
      const seed = await seedRequest(admin, await createBuyer(admin), { enteredAt: ago(30) });
      await addCandidate(admin, seed.missionId, v1, { status: 'contacted', contacted: ago(30) });
      await addCandidate(admin, seed.missionId, v2, { status: 'contacted', contacted: ago(30) });
      await addCandidate(admin, seed.missionId, v3, { status: 'responded', contacted: ago(30), responded: ago(1) });
      const before = await candidateStatuses(admin, seed.missionId);

      for (const who of [support, readOnly, stranger]) {
        await assert.rejects(call(as, who, 'admin_nudge_request_vendors', [seed.requestId, '']), NOT_ALLOWED);
      }
      assert.equal(await allEvents(admin, seed.requestId), 0);

      const first = await call(as, ops, 'admin_nudge_request_vendors', [seed.requestId, 'Quiet since yesterday']);
      assert.deepEqual(first, { ok: true, live: false, nudged: 0, message: 'Leads are not live yet.' });
      assert.deepEqual(await candidateStatuses(admin, seed.missionId), before, 'nothing was sent');
      const { event } = await recorded(admin, seed.requestId, 'nudge', 'not_live');
      assert.equal(event.actor, ops.userId);
      assert.equal(event.reason, 'Quiet since yesterday');

      await assert.rejects(call(as, ops, 'admin_nudge_request_vendors', [seed.requestId, '']), /rate_limited/);
      assert.equal(await allEvents(admin, seed.requestId), 1);

      await setLive(admin, true);
      try {
        await ageEvents(admin, seed.requestId);
        const live = await call(as, ops, 'admin_nudge_request_vendors', [seed.requestId, '']);
        assert.equal(live.live, true);
        assert.equal(live.nudged, 2);
        const after = await candidateStatuses(admin, seed.missionId);
        assert.deepEqual(after.map((c) => c.status), ['nudged', 'nudged', 'responded']);
        assert.ok(after[0].nudged_at && after[1].nudged_at);
        const events = await eventsOf(admin, seed.requestId, 'nudge');
        assert.deepEqual(events.map((e) => e.result), ['not_live', 'done']);
        assert.equal(events[1].data.nudged, 2);
        assert.equal((await auditsOf(admin, seed.requestId, 'nudge')).length, 2);

        await assert.rejects(call(as, ops, 'admin_nudge_request_vendors', [seed.requestId, '']), /rate_limited/);
        await ageEvents(admin, seed.requestId);
        assert.equal((await call(as, ops, 'admin_nudge_request_vendors', [seed.requestId, ''])).nudged, 0, 'nobody is nudged twice');
      } finally {
        await setLive(admin, false);
      }
    },
  },
  {
    name: 'nudge: only a request that is waiting on vendors, and a reason that is too long is refused',
    async run({ admin, as, superAdmin }) {
      const buyer = await createBuyer(admin);
      const awaiting = await seedRequest(admin, buyer, { mission: 'AWAITING_USER' });
      const cancelled = await seedRequest(admin, buyer, { status: 'cancelled', mission: 'CANCELLED' });
      const nothing = await seedRequest(admin, buyer, { status: 'draft', mission: null });
      for (const seed of [awaiting, cancelled, nothing]) {
        await assert.rejects(call(as, superAdmin, 'admin_nudge_request_vendors', [seed.requestId, '']), /not_nudgeable/);
        assert.equal(await allEvents(admin, seed.requestId), 0);
      }
      const open = await seedRequest(admin, buyer);
      await assert.rejects(call(as, superAdmin, 'admin_nudge_request_vendors', [open.requestId, 'x'.repeat(501)]), /text_too_long/);
      await assert.rejects(call(as, superAdmin, 'admin_nudge_request_vendors', [randomUUID(), '']), /no_request/);
    },
  },

  // --- Widen and narrow -----------------------------------------------------------------
  {
    name: 'widen and narrow: the plan cap, never below who was contacted, and not live only records',
    async run({ admin, as, ops, support, readOnly, v1, v2 }) {
      const seed = await seedRequest(admin, await createBuyer(admin), { topN: 4 });
      await addCandidate(admin, seed.missionId, v1, { status: 'contacted', contacted: ago(1) });
      await addCandidate(admin, seed.missionId, v2, { status: 'contacted', contacted: ago(1) });
      const topN = async () =>
        (await admin.query('select top_n from public.missions where id = $1', [seed.missionId])).rows[0].top_n;

      for (const who of [support, readOnly]) {
        await assert.rejects(call(as, who, 'admin_resize_request_search', [seed.requestId, 'widen', 1, '']), NOT_ALLOWED);
      }
      assert.equal(await allEvents(admin, seed.requestId), 0);
      await assert.rejects(call(as, ops, 'admin_resize_request_search', [seed.requestId, 'sideways', 1, '']), /bad_direction/);
      await assert.rejects(call(as, ops, 'admin_resize_request_search', [seed.requestId, 'widen', 1, '']), /plan_cap_reached/);
      assert.equal(await allEvents(admin, seed.requestId), 0);

      const quiet = await call(as, ops, 'admin_resize_request_search', [seed.requestId, 'narrow', 1, 'Too many vendors']);
      assert.equal(quiet.live, false);
      assert.equal(quiet.message, 'Leads are not live yet.');
      assert.equal(await topN(), 4, 'not live changes nothing');
      const { event } = await recorded(admin, seed.requestId, 'narrow', 'not_live');
      assert.deepEqual(event.data, { from: 4, to: 3 });

      await setLive(admin, true);
      try {
        assert.equal((await call(as, ops, 'admin_resize_request_search', [seed.requestId, 'narrow', 1, ''])).top_n, 3);
        assert.equal(await topN(), 3);
        await assert.rejects(call(as, ops, 'admin_resize_request_search', [seed.requestId, 'narrow', 2, '']), /below_contacted/);
        assert.equal((await call(as, ops, 'admin_resize_request_search', [seed.requestId, 'widen', 1, ''])).top_n, 4);
        await assert.rejects(call(as, ops, 'admin_resize_request_search', [seed.requestId, 'widen', 1, '']), /plan_cap_reached/);
        assert.equal(await topN(), 4);
      } finally {
        await setLive(admin, false);
      }
    },
  },
  {
    name: 'widen: a bigger plan allows a bigger search, and a closed request cannot be resized',
    async run({ admin, as, ops }) {
      await admin.query("insert into public.plans (id, slug, audience, name) values ('plan_verify_74', 'verify-74', 'buyer', 'Verify 74')");
      await admin.query(
        `insert into public.plan_versions (plan_id, version, price_minor, period_days, limits)
         values ('plan_verify_74', 1, 0, 30, '{"vendorsPerRequest": 6}'::jsonb)`,
      );
      const buyer = await createBuyer(admin);
      await admin.query(
        `insert into public.subscriptions (user_id, plan_id, version, starts_at, ends_at, status)
         values ($1, 'plan_verify_74', 1, now() - interval '1 day', now() + interval '30 days', 'active')`,
        [buyer.userId],
      );
      const seed = await seedRequest(admin, buyer, { topN: 4 });
      await setLive(admin, true);
      try {
        assert.equal((await call(as, ops, 'admin_resize_request_search', [seed.requestId, 'widen', 2, ''])).top_n, 6);
        await assert.rejects(call(as, ops, 'admin_resize_request_search', [seed.requestId, 'widen', 1, '']), /plan_cap_reached/);
        assert.equal((await detail(as, ops, seed.requestId)).vendor_cap, 6);
      } finally {
        await setLive(admin, false);
      }
      const done = await seedRequest(admin, buyer, { mission: 'BOOKED' });
      await assert.rejects(call(as, ops, 'admin_resize_request_search', [done.requestId, 'narrow', 1, '']), /not_open/);
      const none = await seedRequest(admin, buyer, { status: 'draft', mission: null });
      await assert.rejects(call(as, ops, 'admin_resize_request_search', [none.requestId, 'narrow', 1, '']), /no_mission/);
    },
  },

  // --- Add a vendor ------------------------------------------------------------------------
  {
    name: 'add a vendor: a reason, an approved vendor, not twice; only recorded until leads are live',
    async run({ admin, as, ops, support, readOnly, v1, v2, draft }) {
      const seed = await seedRequest(admin, await createBuyer(admin));
      await addCandidate(admin, seed.missionId, v1, { status: 'contacted', contacted: ago(1) });
      const rows = () => candidateStatuses(admin, seed.missionId);

      for (const who of [support, readOnly]) {
        await assert.rejects(call(as, who, 'admin_add_request_vendor', [seed.requestId, v2.profileId, 'Local expert']), NOT_ALLOWED);
      }
      await assert.rejects(call(as, ops, 'admin_add_request_vendor', [seed.requestId, v2.profileId, '']), /reason_required/);
      await assert.rejects(call(as, ops, 'admin_add_request_vendor', [seed.requestId, v2.profileId, 'abc']), /reason_required/);
      await assert.rejects(call(as, ops, 'admin_add_request_vendor', [seed.requestId, draft.profileId, 'Local expert']), /vendor_not_approved/);
      await assert.rejects(call(as, ops, 'admin_add_request_vendor', [seed.requestId, v1.profileId, 'Local expert']), /already_candidate/);
      await assert.rejects(call(as, ops, 'admin_add_request_vendor', [seed.requestId, randomUUID(), 'Local expert']), /no_vendor/);
      assert.equal(await allEvents(admin, seed.requestId), 0);

      const quiet = await call(as, ops, 'admin_add_request_vendor', [seed.requestId, v2.profileId, 'Knows the estate']);
      assert.equal(quiet.live, false);
      assert.equal((await rows()).length, 1, 'no candidate was added');
      const { event } = await recorded(admin, seed.requestId, 'add_vendor', 'not_live');
      assert.equal(event.reason, 'Knows the estate');
      assert.equal(event.data.vendor_profile_id, v2.profileId);

      await setLive(admin, true);
      try {
        const live = await call(as, ops, 'admin_add_request_vendor', [seed.requestId, v2.profileId, 'Knows the estate']);
        assert.equal(live.live, true);
        const after = await rows();
        assert.deepEqual(after.map((c) => [c.name, c.status]), [['Ada Plumbing', 'contacted'], ['Bola Pipes', 'selected']]);
        assert.equal((await eventsOf(admin, seed.requestId, 'add_vendor')).length, 2);
      } finally {
        await setLive(admin, false);
      }
    },
  },

  // --- Message the buyer ----------------------------------------------------------------------
  {
    name: 'message the buyer: an in-app notice, for operations and support, with no contact details',
    async run({ admin, as, ops, support, superAdmin, readOnly, stranger }) {
      const buyer = await createBuyer(admin);
      const seed = await seedRequest(admin, buyer);
      const message = 'Hello. We are still looking for vendors. We will update you soon.';

      for (const who of [readOnly, stranger]) {
        await assert.rejects(call(as, who, 'admin_message_request_buyer', [seed.requestId, message]), NOT_ALLOWED);
      }
      await assert.rejects(call(as, ops, 'admin_message_request_buyer', [seed.requestId, 'Hi']), /message_required/);
      await assert.rejects(call(as, ops, 'admin_message_request_buyer', [seed.requestId, 'x'.repeat(1001)]), /text_too_long/);
      for (const bad of ['Call me on 0803 123 4567 please', 'Write to me at ade@example.com please']) {
        await assert.rejects(call(as, ops, 'admin_message_request_buyer', [seed.requestId, bad]), /message_has_contact_details/);
      }
      assert.equal(await allEvents(admin, seed.requestId), 0);
      assert.equal((await notesFor(admin, buyer.userId, 'admin_message')).length, 0);

      const sent = await call(as, support, 'admin_message_request_buyer', [seed.requestId, message]);
      assert.equal(sent.ok, true);
      assert.equal(sent.channel, 'in_app');
      assert.match(String(sent.conversation_id), /^[0-9a-f-]{36}$/);
      await call(as, superAdmin, 'admin_message_request_buyer', [seed.requestId, 'Your request is moving along nicely.']);
      const notes = await notesFor(admin, buyer.userId, 'admin_message');
      assert.equal(notes.length, 2);
      assert.equal(notes[0].body, message);
      assert.match(String(notes[0].url), /^\/app\/chat\/open\/\?id=[0-9a-f-]+$/);
      const chat = await admin.query('select sender_role, body from public.messages where conversation_id = $1 order by seq', [sent.conversation_id]);
      assert.deepEqual(chat.rows.map((r) => r.sender_role), ['admin', 'admin'], 'both messages are in the buyer chat');
      assert.match(chat.rows[0].body, /^Re: request /);
      assert.ok(chat.rows[0].body.endsWith(message));
      assert.equal(notes[0].data.request_id, seed.requestId);
      const events = await eventsOf(admin, seed.requestId, 'message_buyer');
      assert.equal(events.length, 2);
      assert.equal(events[0].actor, support.userId);
      assert.equal(events[0].data.channel, 'in_app');
      assert.ok(!JSON.stringify(events[0].data).includes('vendors'), 'the message text is not copied into the log');
      assert.equal((await auditsOf(admin, seed.requestId, 'message_buyer')).length, 2);
    },
  },
  {
    name: 'message the buyer: WhatsApp requests go through the desk, so nothing is sent from here',
    async run({ admin, as, ops }) {
      const identityId = await createIdentity(admin, `+23480${randomDigits(8)}`);
      const wb = await admin.query('insert into public.whatsapp_buyers (whatsapp_identity_id) values ($1) returning id', [identityId]);
      const seed = await seedRequest(admin, null, { source: 'whatsapp', ref: `WA-${randomUUID().slice(0, 6)}`, waBuyerId: wb.rows[0].id, identityId });
      await assert.rejects(call(as, ops, 'admin_message_request_buyer', [seed.requestId, 'Hello there, we have news.']), /use_desk/);
      assert.equal(await allEvents(admin, seed.requestId), 0);
      // A request from the WhatsApp source that also has an app account still goes through the desk.
      const buyer = await createBuyer(admin);
      const both = await seedRequest(admin, buyer, { source: 'whatsapp', ref: `WA-${randomUUID().slice(0, 6)}` });
      await assert.rejects(call(as, ops, 'admin_message_request_buyer', [both.requestId, 'Hello there, we have news.']), /use_desk/);
      assert.equal((await notesFor(admin, buyer.userId, 'admin_message')).length, 0);
    },
  },

  // --- Cancel ------------------------------------------------------------------------------------
  {
    name: 'cancel: needs a reason, stops the search, tells the buyer and the vendors, keeps the reason inside',
    async run({ admin, as, ops, support, readOnly, stranger, v1, v2, v3 }) {
      const buyer = await createBuyer(admin);
      const seed = await seedRequest(admin, buyer);
      await addCandidate(admin, seed.missionId, v1, { status: 'contacted', contacted: ago(2) });
      await addCandidate(admin, seed.missionId, v2, { status: 'responded', contacted: ago(2), responded: ago(1) });
      const identityId = await createIdentity(admin, `+23480${randomDigits(8)}`);
      await addLead(admin, seed, v1, identityId, 'sent');
      // V3 is only an inspection vendor. V1 is both, and must be told once.
      const unpaid = await addInspection(admin, { requestId: seed.requestId, buyerId: buyer.userId, vendor: v3, state: 'SCHEDULED' });
      const reason = 'Buyer asked us to stop looking';

      for (const who of [support, readOnly, stranger]) {
        await assert.rejects(call(as, who, 'admin_cancel_request', [seed.requestId, reason]), NOT_ALLOWED);
      }
      await assert.rejects(call(as, ops, 'admin_cancel_request', [seed.requestId, '']), /reason_required/);
      await assert.rejects(call(as, ops, 'admin_cancel_request', [seed.requestId, 'no']), /reason_required/);
      assert.equal(await allEvents(admin, seed.requestId), 0);

      const done = await call(as, ops, 'admin_cancel_request', [seed.requestId, reason]);
      assert.deepEqual(done, { ok: true, status: 'cancelled', buyer_notified: true, buyer_via_desk: false, vendors_notified: 3 });

      const state = await admin.query(
        `select r.status::text as request_status, m.status::text as mission_status
         from public.requests r join public.missions m on m.request_id = r.id where r.id = $1`,
        [seed.requestId],
      );
      assert.deepEqual(state.rows[0], { request_status: 'cancelled', mission_status: 'CANCELLED' });
      const visit = await admin.query('select state from public.inspection_bookings where id = $1', [unpaid]);
      assert.equal(visit.rows[0].state, 'CANCELLED');
      const visitEvents = await admin.query('select event_type, from_state, to_state from public.inspection_events where booking_id = $1', [unpaid]);
      assert.deepEqual(visitEvents.rows, [{ event_type: 'admin_cancelled', from_state: 'SCHEDULED', to_state: 'CANCELLED' }]);
      const lead = await admin.query('select status from public.vendor_leads where request_id = $1', [seed.requestId]);
      assert.equal(lead.rows[0].status, 'withdrawn');

      const buyerNotes = await notesFor(admin, buyer.userId, 'request_cancelled');
      assert.equal(buyerNotes.length, 1);
      const vendorNotes = [];
      for (const v of [v1, v2, v3]) {
        const own = (await notesFor(admin, v.userId, 'request_cancelled')).filter((n) => n.data.request_id === seed.requestId);
        assert.equal(own.length, 1, 'each vendor is told once');
        vendorNotes.push(...own);
      }
      const allText = JSON.stringify([...buyerNotes, ...vendorNotes].map((n) => [n.title, n.body]));
      assert.ok(!allText.includes('asked us to stop'), 'the reason stays inside the team');

      const { event } = await recorded(admin, seed.requestId, 'cancel', 'done');
      assert.equal(event.reason, reason);
      assert.equal(event.actor, ops.userId);
      assert.deepEqual(event.data, { buyer_notified: true, vendors_notified: 3 });
      assert.equal((await list(as, ops, { category: 'plumbing', status: 'cancelled' })).some((r) => r.id === seed.requestId), true);

      await assert.rejects(call(as, ops, 'admin_cancel_request', [seed.requestId, reason]), /not_open/);
    },
  },
  {
    name: 'cancel: refused while paid work is open, and for requests that are already finished',
    async run({ admin, as, ops, v1 }) {
      const buyer = await createBuyer(admin);
      const withVisit = await seedRequest(admin, buyer);
      await addInspection(admin, { requestId: withVisit.requestId, buyerId: buyer.userId, vendor: v1, state: 'FEE_PAID' });
      const withBooking = await seedRequest(admin, buyer, { mission: 'BOOKED' });
      const offerId = await addOffer(admin, withBooking.missionId, v1);
      await addBooking(admin, withBooking, v1, offerId, 'paid');
      const paidActive = await seedRequest(admin, buyer);
      const offer2 = await addOffer(admin, paidActive.missionId, v1);
      await addBooking(admin, paidActive, v1, offer2, 'paid');

      for (const seed of [withVisit, paidActive]) {
        await assert.rejects(call(as, ops, 'admin_cancel_request', [seed.requestId, 'Buyer changed mind']), /has_paid_work/);
        const row = await admin.query('select status::text as status from public.requests where id = $1', [seed.requestId]);
        assert.equal(row.rows[0].status, 'active');
        assert.equal(await allEvents(admin, seed.requestId), 0);
      }
      await assert.rejects(call(as, ops, 'admin_cancel_request', [withBooking.requestId, 'Buyer changed mind']), /not_open/);
      const expired = await seedRequest(admin, buyer, { mission: 'EXPIRED' });
      await assert.rejects(call(as, ops, 'admin_cancel_request', [expired.requestId, 'Buyer changed mind']), /not_open/);
      await assert.rejects(call(as, ops, 'admin_cancel_request', [randomUUID(), 'Buyer changed mind']), /no_request/);
    },
  },
  {
    name: 'cancel: a WhatsApp buyer is not messaged from here, and a draft with no search can be cancelled',
    async run({ admin, as, ops }) {
      const identityId = await createIdentity(admin, `+23480${randomDigits(8)}`);
      const wb = await admin.query('insert into public.whatsapp_buyers (whatsapp_identity_id) values ($1) returning id', [identityId]);
      const seed = await seedRequest(admin, null, { source: 'whatsapp', ref: `WA-${randomUUID().slice(0, 6)}`, waBuyerId: wb.rows[0].id, identityId });
      const done = await call(as, ops, 'admin_cancel_request', [seed.requestId, 'Buyer asked on WhatsApp']);
      assert.equal(done.buyer_notified, false);
      assert.equal(done.buyer_via_desk, true);

      const buyer = await createBuyer(admin);
      const draft = await seedRequest(admin, buyer, { status: 'draft', mission: null });
      const quiet = await call(as, ops, 'admin_cancel_request', [draft.requestId, 'Left unfinished']);
      assert.equal(quiet.ok, true);
      assert.equal(quiet.vendors_notified, 0);
      assert.equal((await notesFor(admin, buyer.userId, 'request_cancelled')).length, 1);
    },
  },

  // --- Reassign an inspection ------------------------------------------------------------------------
  {
    name: 'reassign: only before the visit, only to an approved ID-verified vendor, with a reason',
    async run({ admin, as, ops, support, readOnly, v1, v2, phoneOnly, draft }) {
      const buyer = await createBuyer(admin);
      const seed = await seedRequest(admin, buyer);
      const accepted = await addInspection(admin, { requestId: seed.requestId, buyerId: buyer.userId, vendor: v1, state: 'ACCEPTED', code: '4821' });
      const paid = await addInspection(admin, { requestId: seed.requestId, buyerId: buyer.userId, vendor: v1, state: 'FEE_PAID' });
      const arrived = await addInspection(admin, { requestId: seed.requestId, buyerId: buyer.userId, vendor: v1, state: 'ARRIVED' });
      const loose = await addInspection(admin, { vendor: v1, state: 'ACCEPTED' });
      const reason = 'Vendor stopped answering';

      for (const who of [support, readOnly]) {
        await assert.rejects(call(as, who, 'admin_reassign_inspection', [accepted, v2.profileId, reason]), NOT_ALLOWED);
      }
      await assert.rejects(call(as, ops, 'admin_reassign_inspection', [accepted, v2.profileId, '']), /reason_required/);
      await assert.rejects(call(as, ops, 'admin_reassign_inspection', [accepted, phoneOnly.profileId, reason]), /vendor_not_verified/);
      await assert.rejects(call(as, ops, 'admin_reassign_inspection', [accepted, draft.profileId, reason]), /vendor_not_verified/);
      await assert.rejects(call(as, ops, 'admin_reassign_inspection', [accepted, v1.profileId, reason]), /same_vendor/);
      await assert.rejects(call(as, ops, 'admin_reassign_inspection', [accepted, randomUUID(), reason]), /no_vendor/);
      await assert.rejects(call(as, ops, 'admin_reassign_inspection', [randomUUID(), v2.profileId, reason]), /no_booking/);
      await assert.rejects(call(as, ops, 'admin_reassign_inspection', [arrived, v2.profileId, reason]), /not_reassignable/);
      await assert.rejects(call(as, ops, 'admin_reassign_inspection', [loose, v2.profileId, reason]), /no_request_link/);
      assert.equal(await allEvents(admin, seed.requestId), 0);

      const moved = await call(as, ops, 'admin_reassign_inspection', [accepted, v2.profileId, reason]);
      assert.deepEqual(moved, { ok: true, state: 'INSPECTION_REQUESTED' });
      const row = await admin.query('select state, vendor_profile_id from public.inspection_bookings where id = $1', [accepted]);
      assert.deepEqual(row.rows[0], { state: 'INSPECTION_REQUESTED', vendor_profile_id: v2.profileId });
      const history = await admin.query('select event_type, from_state, to_state from public.inspection_events where booking_id = $1', [accepted]);
      assert.deepEqual(history.rows, [{ event_type: 'admin_reassigned', from_state: 'ACCEPTED', to_state: 'INSPECTION_REQUESTED' }]);
      assert.equal((await notesFor(admin, v2.userId, 'inspection_assigned')).filter((n) => n.data.booking_id === accepted).length, 1);
      assert.equal((await notesFor(admin, v1.userId, 'inspection_reassigned')).filter((n) => n.data.booking_id === accepted).length, 1);
      const { event } = await recorded(admin, seed.requestId, 'reassign_inspection', 'done');
      assert.equal(event.reason, reason);
      assert.equal(event.data.booking_id, accepted);
      assert.equal(event.data.new_vendor_profile_id, v2.profileId);

      // A visit whose fee is paid stays paid, with the new vendor.
      const kept = await call(as, ops, 'admin_reassign_inspection', [paid, v2.profileId, reason]);
      assert.equal(kept.state, 'FEE_PAID');

      const d = await detail(as, ops, seed.requestId);
      assert.ok(!JSON.stringify(d).includes('4821'));
      assert.ok(d.timeline.some((t) => t.kind === 'admin_reassign_inspection'));
      assert.ok(!d.timeline.some((t) => t.kind === 'inspection_inspection_requested'), 'the admin move is not shown as a visit step');
      assert.equal(d.actions.length, 2);
      assert.equal(d.inspections.find((i) => i.id === arrived).can_reassign, false);
      assert.equal(d.inspections.find((i) => i.id === paid).can_reassign, true);
    },
  },

  // --- Close as unmet demand ----------------------------------------------------------------------------
  {
    name: 'close as unmet demand: writes unmet_demand, ends the search, tells the buyer, hides contact details',
    async run({ admin, as, ops, support, readOnly }) {
      const buyer = await createBuyer(admin);
      const seed = await seedRequest(admin, buyer, {
        category: 'solar',
        topN: 4,
        matched: 2,
        need: { typeSlug: 'install', items: [{ serviceSlug: 'solar-install' }], summary: 'Call 0803 123 4567 about solar' },
      });
      const reason = 'No solar vendors in Lekki yet';
      for (const who of [support, readOnly]) {
        await assert.rejects(call(as, who, 'admin_close_request_unmet', [seed.requestId, reason]), NOT_ALLOWED);
      }
      await assert.rejects(call(as, ops, 'admin_close_request_unmet', [seed.requestId, '']), /reason_required/);
      assert.equal(await allEvents(admin, seed.requestId), 0);

      const done = await call(as, ops, 'admin_close_request_unmet', [seed.requestId, reason]);
      assert.deepEqual(done, { ok: true, status: 'unmet', buyer_notified: true, buyer_via_desk: false });
      const state = await admin.query(
        `select r.status::text as request_status, m.status::text as mission_status
         from public.requests r join public.missions m on m.request_id = r.id where r.id = $1`,
        [seed.requestId],
      );
      assert.deepEqual(state.rows[0], { request_status: 'closed', mission_status: 'EXPIRED' });
      const unmet = await admin.query('select * from public.unmet_demand where request_id = $1', [seed.requestId]);
      assert.equal(unmet.rows.length, 1);
      assert.equal(unmet.rows[0].category_slug, 'solar');
      assert.equal(unmet.rows[0].area_slug, 'lekki');
      assert.equal(unmet.rows[0].matched_count, 2);
      assert.equal(unmet.rows[0].required_count, 4);
      assert.equal(unmet.rows[0].mission_id, seed.missionId);
      assert.equal(unmet.rows[0].need_snapshot.closed_by_admin, true);
      assert.equal(unmet.rows[0].need_snapshot.summary, 'Call [number hidden] about solar');
      assert.equal((await notesFor(admin, buyer.userId, 'request_closed')).length, 1);
      const { event } = await recorded(admin, seed.requestId, 'close_unmet', 'done');
      assert.equal(event.reason, reason);
      assert.equal((await list(as, ops, { category: 'solar', status: 'unmet' })).some((r) => r.id === seed.requestId), true);
      assert.equal((await detail(as, ops, seed.requestId)).unmet_demand.length, 1);

      await assert.rejects(call(as, ops, 'admin_close_request_unmet', [seed.requestId, reason]), /not_open/);
    },
  },
  {
    name: 'close as unmet demand: a WhatsApp buyer is told through the desk',
    async run({ admin, as, ops }) {
      const identityId = await createIdentity(admin, `+23480${randomDigits(8)}`);
      const wb = await admin.query('insert into public.whatsapp_buyers (whatsapp_identity_id) values ($1) returning id', [identityId]);
      const seed = await seedRequest(admin, null, { source: 'whatsapp', ref: `WA-${randomUUID().slice(0, 6)}`, waBuyerId: wb.rows[0].id, identityId });
      const done = await call(as, ops, 'admin_close_request_unmet', [seed.requestId, 'No vendors for this']);
      assert.equal(done.buyer_notified, false);
      assert.equal(done.buyer_via_desk, true);
    },
  },

  // --- Roles, in one place -------------------------------------------------------------------------------------
  {
    name: 'roles: support can only message, read-only can do nothing, and refused calls leave no trace',
    async run({ admin, as, support, readOnly, stranger, v1, v2 }) {
      const buyer = await createBuyer(admin);
      const seed = await seedRequest(admin, buyer);
      const booking = await addInspection(admin, { requestId: seed.requestId, buyerId: buyer.userId, vendor: v1, state: 'ACCEPTED' });
      const doomed = [
        ['admin_nudge_request_vendors', [seed.requestId, '']],
        ['admin_resize_request_search', [seed.requestId, 'narrow', 1, '']],
        ['admin_add_request_vendor', [seed.requestId, v2.profileId, 'Local expert']],
        ['admin_cancel_request', [seed.requestId, 'Buyer changed mind']],
        ['admin_reassign_inspection', [booking, v2.profileId, 'Vendor stopped answering']],
        ['admin_close_request_unmet', [seed.requestId, 'No vendors here']],
      ];
      for (const who of [support, readOnly, stranger]) {
        for (const [name, args] of doomed) {
          await assert.rejects(call(as, who, name, args), NOT_ALLOWED, name);
        }
      }
      for (const who of [readOnly, stranger]) {
        await assert.rejects(call(as, who, 'admin_message_request_buyer', [seed.requestId, 'Hello, we have news.']), NOT_ALLOWED);
      }
      for (const [name, args] of [...doomed, ['admin_message_request_buyer', [seed.requestId, 'Hello, we have news.']]]) {
        const sql = `select public.${name}(${args.map((_, i) => `$${i + 1}`).join(', ')})`;
        await assert.rejects(as({ role: 'anon' }, (c) => c.query(sql, args)), DENIED, name);
      }
      assert.equal(await allEvents(admin, seed.requestId), 0);
      const audits = await admin.query("select count(*)::int as n from public.audit_log where record_id = $1 and action like 'request\\_%'", [seed.requestId]);
      assert.equal(audits.rows[0].n, 0);
      const row = await admin.query('select state from public.inspection_bookings where id = $1', [booking]);
      assert.equal(row.rows[0].state, 'ACCEPTED');
    },
  },

  // --- Numbers ---------------------------------------------------------------------------------------------------
  {
    name: 'operations numbers: every figure moves by exactly what was added to the tables',
    async run(ctx) {
      const { admin, as, ops, readOnly, v1 } = ctx;
      const summary = () => call(as, readOnly, 'admin_ops_summary', [24]);
      const before = await summary();
      const buyer = await createBuyer(admin);

      await seedRequest(admin, buyer, { createdAt: ago(72) }); // old: not today
      const today = await seedRequest(admin, buyer); // today
      await seedRequest(admin, buyer, { enteredAt: ago(40) }); // today and stuck
      const ready = await seedRequest(admin, buyer, { mission: 'AWAITING_USER' }); // quotes ready
      const offerId = await addOffer(admin, ready.missionId, v1);
      await seedRequest(admin, buyer, { mission: 'RANKING' }); // ranking but no quotes: not ready
      await addInspection(admin, { requestId: today.requestId, buyerId: buyer.userId, vendor: v1, state: 'SCHEDULED' }); // open
      await addInspection(admin, { requestId: today.requestId, buyerId: buyer.userId, vendor: v1, state: 'COMPLETED' }); // done
      await addInspection(admin, { requestId: today.requestId, buyerId: buyer.userId, vendor: v1, state: 'CANCELLED' }); // stopped
      await addBooking(admin, ready, v1, offerId, 'awaiting_payment'); // booking today
      const extra = await createVendor(admin, ctx.as, { status: 'approved' });
      assert.ok(extra.profileId);

      const after = await summary();
      assert.equal(after.requests_today - before.requests_today, 4);
      assert.equal(after.quotes_ready - before.quotes_ready, 1);
      assert.equal(after.inspections_open - before.inspections_open, 1);
      assert.equal(after.bookings_today - before.bookings_today, 1);
      assert.equal(after.stuck - before.stuck, 1);
      assert.equal(after.active_vendors - before.active_vendors, 1);
      assert.equal(after.stuck_hours, 24);
      assert.equal(after.leads_live, false);
      // The stuck number follows the hours given.
      const tight = await call(as, ops, 'admin_ops_summary', [1]);
      assert.equal(tight.stuck_hours, 1);
      assert.ok(tight.stuck >= after.stuck);
    },
  },

  // --- Funnel -----------------------------------------------------------------------------------------------------
  {
    name: 'inspection funnel: each step counted from the state or the history, inside the date range only',
    async run({ admin, as, readOnly, stranger, v1 }) {
      const buyer = await createBuyer(admin);
      for (let i = 0; i < 3; i += 1) await seedRequest(admin, buyer, { createdAt: '2020-03-10T10:00:00Z' });
      await seedRequest(admin, buyer, { createdAt: '2020-04-10T10:00:00Z' });

      const at = '2020-03-10T10:00:00Z';
      const make = (state, extra = {}) => addInspection(admin, { state, vendor: v1, createdAt: at, ...extra });
      await make('INSPECTION_REQUESTED');
      await make('FEE_PAID');
      await make('QUOTE_APPROVED');
      const stopped = await make('CANCELLED');
      for (const s of ['FEE_PAID', 'ARRIVED', 'QUOTE_SUBMITTED']) await addInspectionEvent(admin, stopped, s);
      const finished = await make('COMPLETED');
      await addInspectionEvent(admin, finished, 'JOB_PAID');
      await make('WARRANTY');
      await make('CLOSED', { remedy: 'Redo the seal' });
      // Outside the range, and the Lagos-day edge (23:30 UTC on 31 March is 1 April in Lagos).
      await addInspection(admin, { state: 'JOB_PAID', vendor: v1, createdAt: '2020-04-10T10:00:00Z' });
      await addInspection(admin, { state: 'INSPECTION_REQUESTED', vendor: v1, createdAt: '2020-03-31T23:30:00Z' });

      const march = await call(as, readOnly, 'admin_inspection_funnel', ['2020-03-01', '2020-03-31']);
      assert.deepEqual(
        { ...march, from: undefined, to: undefined },
        {
          from: undefined,
          to: undefined,
          requests: 3,
          inspections_booked: 7,
          paid: 6,
          completed: 3,
          quotes: 5,
          approvals: 4,
          jobs: 3,
          warranty_claims: 2,
        },
      );
      assert.equal(march.from, '2020-03-01');
      assert.equal(march.to, '2020-03-31');

      const edge = await call(as, readOnly, 'admin_inspection_funnel', ['2020-04-01', '2020-04-01']);
      assert.equal(edge.inspections_booked, 1);
      assert.equal(edge.paid, 0);
      const april = await call(as, readOnly, 'admin_inspection_funnel', ['2020-04-02', '2020-04-30']);
      assert.equal(april.inspections_booked, 1);
      assert.equal(april.jobs, 1);
      assert.equal(april.requests, 1);
      assert.equal(april.warranty_claims, 0);

      await assert.rejects(call(as, readOnly, 'admin_inspection_funnel', ['2020-04-02', '2020-03-01']), /bad_range/);
      await assert.rejects(call(as, stranger, 'admin_inspection_funnel', ['2020-03-01', '2020-03-31']), NOT_ALLOWED);
      const recent = await call(as, readOnly, 'admin_inspection_funnel', [null, null]);
      assert.equal(typeof recent.from, 'string');
      assert.equal(typeof recent.to, 'string');
    },
  },
];

// ---------------------------------------------------------------------------
// Small helpers used by the tests above
// ---------------------------------------------------------------------------

/** A WhatsApp-source request with a real identity and buyer. */
async function seedRequestWhatsapp(admin, o) {
  const identityId = await createIdentity(admin, `+23480${randomDigits(8)}`);
  const wb = await admin.query('insert into public.whatsapp_buyers (whatsapp_identity_id) values ($1) returning id', [identityId]);
  return seedRequest(admin, null, {
    ...o,
    source: 'whatsapp',
    ref: `WA-${randomUUID().slice(0, 8).toUpperCase()}`,
    waBuyerId: wb.rows[0].id,
    identityId,
  });
}
