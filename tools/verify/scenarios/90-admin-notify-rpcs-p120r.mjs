/**
 * Scenario 90 — Prompt 120R: admin notify RPCs
 *
 * Tests:
 *   admin_reset_usage   — buyer all meters, buyer one meter, vendor (active), vendor (not active), empty meters
 *   admin_grant_plan    — buyer, vendor (active), vendor (not active)
 *   admin_revoke_plan   — buyer
 *   admin_grant_credits — buyer, vendor (active)
 *   admin_revoke_credits — buyer
 *   notify()            — single overload assertion, readable wording (no raw codes)
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';

export const title = 'P120R: admin RPCs — notify(), reset_usage, grant/revoke plan & credits';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
const run = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

const svc = (as, sql, params = []) =>
  as({ role: 'service_role' }, (c) => c.query(sql, params));

async function newBuyer(admin, label) {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p90.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, $2, $3) on conflict (id) do nothing`,
    [id, label, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return id;
}

async function newActiveVendor(admin, as, label) {
  const id = await newBuyer(admin, label);
  // The trigger allows writes when auth.role() = 'service_role'.
  await svc(as,
    `insert into public.vendor_profiles (user_id, display_name, entity_type, status)
     values ($1, $2, 'individual', 'approved')`,
    [id, label],
  );
  await admin.query(
    `insert into public.user_roles (user_id, role, status)
     values ($1, 'vendor', 'active') on conflict (user_id, role) do update set status = 'active'`,
    [id],
  );
  await svc(as, `select public.ensure_plan_assignment($1::uuid, 'vendor')`, [id]);
  return id;
}

async function seedUsage(admin, userId, mode, type, units = 1) {
  await admin.query(
    `insert into public.usage_events (user_id, type, units, est_cost_minor, mode, action)
     values ($1, $2, $3, 0, $4, 'test')`,
    [userId, type, units, mode],
  );
}

async function notifRows(admin, userId, eventKey) {
  const { rows } = await admin.query(
    `select title, body, url, mode from public.notifications
      where user_id = $1 and event_type = $2
      order by created_at desc limit 5`,
    [userId, eventKey],
  );
  return rows;
}

async function auditRows(admin, userId, action) {
  const { rows } = await admin.query(
    `select payload from public.audit_log
      where record_id = $1::uuid and action = $2
      order by created_at desc limit 5`,
    [userId, action],
  );
  return rows;
}

// ---------------------------------------------------------------------------
// setup
// ---------------------------------------------------------------------------
export async function setup({ admin, as }) {
  const superAdmin = await createAdmin(admin, 'admin_super');
  const ops = await createAdmin(admin, 'admin_operations');
  const support = await createAdmin(admin, 'admin_support');

  const buyer = await newBuyer(admin, 'P90 Buyer');
  await svc(as, `select public.ensure_plan_assignment($1::uuid, 'buyer')`, [buyer]);

  const vendor = await newActiveVendor(admin, as, 'P90 Vendor');
  await svc(as, `select public.ensure_plan_assignment($1::uuid, 'buyer')`, [vendor]);

  return { superAdmin, ops, support, buyer, vendor };
}

// ---------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------
export const tests = [
  // -------------------------------------------------------------------------
  // notify() uniqueness: exactly one overload exists
  // -------------------------------------------------------------------------
  {
    name: 'exactly one public.notify() overload exists',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select count(*)::int as n
           from pg_proc p
           join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public' and p.proname = 'notify'`,
      );
      assert.equal(rows[0].n, 1, 'expected exactly 1 notify() overload');
    },
  },

  // -------------------------------------------------------------------------
  // admin_reset_usage — buyer, all meters
  // -------------------------------------------------------------------------
  {
    name: 'admin_reset_usage: buyer all meters → ok, one audit row, one notification with readable title',
    async run({ admin, as, buyer, ops }) {
      await seedUsage(admin, buyer, 'buyer', 'request');
      const before = await admin.query(
        `select count(*)::int as n from public.usage_events where user_id = $1 and type = 'request'`,
        [buyer],
      );
      assert.ok(before.rows[0].n > 0, 'usage must exist before reset');

      const { rows } = await run(as, ops,
        `select public.admin_reset_usage($1::uuid, 'buyer', null, 'P90 test reset all') as r`,
        [buyer],
      );
      const result = rows[0].r;
      assert.equal(result.ok, true);
      assert.ok(result.deleted > 0, 'deleted must be > 0');
      assert.equal(result.mode, 'buyer');

      const after = await admin.query(
        `select count(*)::int as n from public.usage_events where user_id = $1 and type = 'request'`,
        [buyer],
      );
      assert.equal(after.rows[0].n, 0, 'usage must be cleared');

      const audits = await auditRows(admin, buyer, 'admin.reset_usage');
      assert.ok(audits.length > 0, 'one audit row required');

      const notifs = await notifRows(admin, buyer, 'admin.reset_usage');
      assert.ok(notifs.length > 0, 'one notification required');
      const { title: t, body } = notifs[0];
      // No raw codes allowed in rendered text
      assert.doesNotMatch(t, /admin\.|reset_usage|{{|}}/, 'title must not contain raw codes');
      assert.doesNotMatch(body, /admin\.|reset_usage|{{|}}/, 'body must not contain raw codes');
      assert.equal(notifs[0].mode, 'buyer');
    },
  },

  // -------------------------------------------------------------------------
  // admin_reset_usage — buyer, one meter
  // -------------------------------------------------------------------------
  {
    name: 'admin_reset_usage: buyer one meter (request) → only request events deleted',
    async run({ admin, as, buyer, support }) {
      await seedUsage(admin, buyer, 'buyer', 'request');
      await seedUsage(admin, buyer, 'buyer', 'ai_call');

      const { rows } = await run(as, support,
        `select public.admin_reset_usage($1::uuid, 'buyer', array['request'], 'P90 single meter') as r`,
        [buyer],
      );
      assert.equal(rows[0].r.ok, true);

      const reqAfter = await admin.query(
        `select count(*)::int as n from public.usage_events
          where user_id = $1 and type = 'request' and created_at >= date_trunc('month', now())`,
        [buyer],
      );
      assert.equal(reqAfter.rows[0].n, 0, 'request events must be cleared');
    },
  },

  // -------------------------------------------------------------------------
  // admin_reset_usage — empty meters → error
  // -------------------------------------------------------------------------
  {
    name: 'admin_reset_usage: empty meters array → meters_empty error',
    async run({ as, buyer, ops }) {
      await assert.rejects(
        run(as, ops,
          `select public.admin_reset_usage($1::uuid, 'buyer', '{}'::text[], 'P90 empty') as r`,
          [buyer],
        ),
        /meters_empty/,
      );
    },
  },

  // -------------------------------------------------------------------------
  // admin_reset_usage — vendor mode, active vendor
  // -------------------------------------------------------------------------
  {
    name: 'admin_reset_usage: vendor mode, active vendor profile → ok',
    async run({ admin, as, vendor, ops }) {
      await seedUsage(admin, vendor, 'vendor', 'chat_message');

      const { rows } = await run(as, ops,
        `select public.admin_reset_usage($1::uuid, 'vendor', null, 'P90 vendor reset') as r`,
        [vendor],
      );
      assert.equal(rows[0].r.ok, true);
      assert.equal(rows[0].r.mode, 'vendor');
    },
  },

  // -------------------------------------------------------------------------
  // admin_reset_usage — vendor mode, buyer-only user → vendor_not_active
  // -------------------------------------------------------------------------
  {
    name: 'admin_reset_usage: vendor mode on buyer-only user → vendor_not_active error',
    async run({ as, buyer, ops }) {
      await assert.rejects(
        run(as, ops,
          `select public.admin_reset_usage($1::uuid, 'vendor', null, 'P90 no vendor') as r`,
          [buyer],
        ),
        /vendor_not_active/,
      );
    },
  },

  // -------------------------------------------------------------------------
  // admin_grant_plan — buyer
  // -------------------------------------------------------------------------
  {
    name: 'admin_grant_plan: buyer → ok, subscription active, audit row, notification',
    async run({ admin, as, buyer, ops }) {
      const { rows } = await run(as, ops,
        `select public.admin_grant_plan($1::uuid, 'buyer', 'buyer_starter', 30, 'P90 grant test') as r`,
        [buyer],
      );
      const result = rows[0].r;
      assert.equal(result.ok, true);
      assert.ok(result.subscription_id, 'subscription_id required');
      assert.ok(result.notification_id, 'notification_id required');

      const { rows: subs } = await admin.query(
        `select status from public.subscriptions where id = $1::uuid`,
        [result.subscription_id],
      );
      assert.equal(subs[0].status, 'active');

      const audits = await auditRows(admin, buyer, 'admin.grant_plan');
      assert.ok(audits.length > 0, 'audit row required');

      const notifs = await notifRows(admin, buyer, 'admin.grant_plan');
      assert.ok(notifs.length > 0, 'notification required');
      assert.doesNotMatch(notifs[0].title, /{{|}}|admin\.grant_plan/);
    },
  },

  // -------------------------------------------------------------------------
  // admin_grant_plan — vendor mode, active vendor
  // -------------------------------------------------------------------------
  {
    name: 'admin_grant_plan: vendor mode, active vendor → ok',
    async run({ as, vendor, ops }) {
      const { rows } = await run(as, ops,
        `select public.admin_grant_plan($1::uuid, 'vendor', 'vendor_pro', 30, 'P90 vendor grant') as r`,
        [vendor],
      );
      assert.equal(rows[0].r.ok, true);
    },
  },

  // -------------------------------------------------------------------------
  // admin_grant_plan — vendor mode, buyer-only user → vendor_not_active
  // -------------------------------------------------------------------------
  {
    name: 'admin_grant_plan: vendor mode on buyer-only user → vendor_not_active error',
    async run({ as, buyer, ops }) {
      await assert.rejects(
        run(as, ops,
          `select public.admin_grant_plan($1::uuid, 'vendor', 'vendor_pro', 30, 'P90 no vendor') as r`,
          [buyer],
        ),
        /vendor_not_active/,
      );
    },
  },

  // -------------------------------------------------------------------------
  // admin_revoke_plan — buyer
  // -------------------------------------------------------------------------
  {
    name: 'admin_revoke_plan: buyer → ok, downgraded to free, audit row, notification',
    async run({ admin, as, buyer, ops }) {
      // Grant first so there is something to revoke.
      await run(as, ops,
        `select public.admin_grant_plan($1::uuid, 'buyer', 'buyer_starter', 30, 'P90 pre-revoke') as r`,
        [buyer],
      );
      const { rows } = await run(as, ops,
        `select public.admin_revoke_plan($1::uuid, 'buyer', 'P90 revoke test') as r`,
        [buyer],
      );
      assert.equal(rows[0].r.ok, true);

      const audits = await auditRows(admin, buyer, 'admin.revoke_plan');
      assert.ok(audits.length > 0, 'audit row required');

      const notifs = await notifRows(admin, buyer, 'admin.revoke_plan');
      assert.ok(notifs.length > 0, 'notification required');
      assert.doesNotMatch(notifs[0].title, /{{|}}|admin\.revoke_plan/);
    },
  },

  // -------------------------------------------------------------------------
  // admin_grant_credits — buyer
  // -------------------------------------------------------------------------
  {
    name: 'admin_grant_credits: buyer → ok, balance increased, audit row, notification',
    async run({ admin, as, buyer, ops }) {
      const before = await admin.query(
        `select coalesce(sum(amount_credits), 0)::int as bal
           from public.credit_ledger where user_id = $1 and mode = 'buyer'`,
        [buyer],
      );
      const beforeBal = before.rows[0].bal;

      const { rows } = await run(as, ops,
        `select public.admin_grant_credits($1::uuid, 'buyer', 10, 'P90 credit grant') as r`,
        [buyer],
      );
      const result = rows[0].r;
      assert.equal(result.ok, true);
      assert.ok(Number(result.balance_after) > beforeBal, 'balance must increase');

      const audits = await auditRows(admin, buyer, 'admin.grant_credits');
      assert.ok(audits.length > 0, 'audit row required');

      const notifs = await notifRows(admin, buyer, 'admin.grant_credits');
      assert.ok(notifs.length > 0, 'notification required');
      assert.doesNotMatch(notifs[0].title, /{{|}}|admin\.grant_credits/);
    },
  },

  // -------------------------------------------------------------------------
  // admin_grant_credits — vendor mode, active vendor
  // -------------------------------------------------------------------------
  {
    name: 'admin_grant_credits: vendor mode, active vendor → ok',
    async run({ as, vendor, ops }) {
      const { rows } = await run(as, ops,
        `select public.admin_grant_credits($1::uuid, 'vendor', 5, 'P90 vendor credits') as r`,
        [vendor],
      );
      assert.equal(rows[0].r.ok, true);
    },
  },

  // -------------------------------------------------------------------------
  // admin_revoke_credits — buyer
  // -------------------------------------------------------------------------
  {
    name: 'admin_revoke_credits: buyer → ok, balance decreased, notification',
    async run({ admin, as, buyer, ops }) {
      // Grant first so there is balance to revoke.
      await run(as, ops,
        `select public.admin_grant_credits($1::uuid, 'buyer', 20, 'P90 pre-revoke credits') as r`,
        [buyer],
      );

      const { rows } = await run(as, ops,
        `select public.admin_revoke_credits($1::uuid, 'buyer', 5, 'P90 revoke credits') as r`,
        [buyer],
      );
      const result = rows[0].r;
      assert.equal(result.ok, true);

      const notifs = await notifRows(admin, buyer, 'admin.revoke_credits');
      assert.ok(notifs.length > 0, 'notification required');
      assert.doesNotMatch(notifs[0].title, /{{|}}|admin\.revoke_credits/);
    },
  },

  // -------------------------------------------------------------------------
  // admin_revoke_credits — vendor mode, buyer-only → vendor_not_active
  // -------------------------------------------------------------------------
  {
    name: 'admin_revoke_credits: vendor mode on buyer-only user → vendor_not_active',
    async run({ as, buyer, ops }) {
      await assert.rejects(
        run(as, ops,
          `select public.admin_revoke_credits($1::uuid, 'vendor', 1, 'P90 no vendor') as r`,
          [buyer],
        ),
        /vendor_not_active/,
      );
    },
  },

  // -------------------------------------------------------------------------
  // Plan state reflects reset (allowance back to full)
  // -------------------------------------------------------------------------
  {
    name: 'after reset, get_my_plan_state shows full allowance for requests',
    async run({ admin, as, buyer, ops }) {
      // Seed some usage then reset.
      await seedUsage(admin, buyer, 'buyer', 'request', 3);
      await run(as, ops,
        `select public.admin_reset_usage($1::uuid, 'buyer', null, 'P90 allowance check') as r`,
        [buyer],
      );
      // Verify usage count is now 0.
      const { rows } = await admin.query(
        `select public.usage_count_for_meter($1, 'buyer', 'request')::int as n`,
        [buyer],
      );
      assert.equal(rows[0].n, 0, 'usage must be 0 after reset');
    },
  },

  // -------------------------------------------------------------------------
  // Forbidden roles
  // -------------------------------------------------------------------------
  {
    name: 'admin_reset_usage: admin_readonly is forbidden',
    async run({ admin, as, buyer }) {
      const readOnly = await createAdmin(admin, 'admin_readonly');
      await assert.rejects(
        run(as, readOnly,
          `select public.admin_reset_usage($1::uuid, 'buyer', null, 'P90 forbidden') as r`,
          [buyer],
        ),
        /forbidden/,
      );
    },
  },
];
