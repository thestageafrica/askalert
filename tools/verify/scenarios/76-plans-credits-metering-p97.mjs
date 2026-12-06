import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';

export const title = 'Prompt 97: consume_entitlement, credits, mode isolation';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');

const call = (as, who, sql, params = []) =>
  as(typeof who === 'string' ? { role: 'authenticated', sub: who } : signed(who), (c) =>
    c.query(sql, params),
  );

function signed(who) {
  return typeof who === 'string'
    ? { role: 'authenticated', sub: who }
    : { role: 'authenticated', sub: who.userId ?? who.sub };
}

async function newUser(admin, label) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [
    userId,
    `${userId}@p97.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, $2, $3)
     on conflict (id) do nothing`,
    [userId, label, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

/** Sender files that must mention consume_entitlement (static check). */
const SENDER_FILES = [
  'supabase/migrations/20260389000003_plans_credits_metering_p97_engines.sql',
  'supabase/migrations/20260389000002_plans_credits_metering_p97_api.sql',
  'supabase/migrations/20260390000001_engine_delivery_p99.sql',
  'packages/channels/src/whatsapp/outbox-worker.ts',
  'supabase/functions/process-jobs/outbox-store.ts',
  'supabase/functions/process-jobs/buyer-deliveries.ts',
];

export const tests = [
  {
    name: 'static check: every known sender references consume_entitlement',
    async run() {
      for (const rel of SENDER_FILES) {
        const text = readFileSync(join(repoRoot, rel), 'utf8');
        assert.match(
          text,
          /consume_entitlement/,
          `${rel} must call or wire consume_entitlement`,
        );
      }
    },
  },
  {
    name: 'allowance then credits; idempotency; per-mode isolation; race on last credit',
    async run({ admin, as }) {
      const buyer = await newUser(admin, 'P97 Buyer');
      const ops = await createAdmin(admin, 'admin_operations');

      // Seed free plan assignment + tiny relay limit via subscription.
      await admin.query(
        `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
         values ($1, 'plan_buyer_free', 2, 'buyer', now() - interval '1 hour', now() + interval '30 days', 'active')`,
        [buyer],
      );

      // Ensure plan versions exist (migration seeds them).
      const limits = (
        await admin.query(
          `select limits from public.plan_versions where plan_id = 'plan_buyer_free' order by version desc limit 1`,
        )
      ).rows[0]?.limits;
      assert.ok(limits);

      // Burn relay allowance to the limit with unique keys.
      const relayLimit = Number(limits.relayedMessages ?? 30);
      for (let i = 0; i < relayLimit; i += 1) {
        const res = (
          await call(
            as,
            buyer,
            `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
            [buyer, `p97-relay-${buyer}-${i}`],
          )
        ).rows[0].r;
        assert.notEqual(res.outcome, 'block', `relay ${i} should not block yet`);
      }

      // Next relay without credits → block with plain language.
      const blocked = (
        await call(
          as,
          buyer,
          `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
          [buyer, `p97-relay-block-${buyer}`],
        )
      ).rows[0].r;
      assert.equal(blocked.outcome, 'block');
      assert.match(String(blocked.reason), /chat messages|used all/i);
      assert.match(String(blocked.next_step), /Top up|Starter|credits/i);

      // Grant credits, then overage spends credits before blocking.
      await call(as, ops, `select public.admin_grant_credits($1, 'buyer', 50, 'P97 test grant') as r`, [
        buyer,
      ]);
      const spent = (
        await call(
          as,
          buyer,
          `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
          [buyer, `p97-relay-credit-${buyer}`],
        )
      ).rows[0].r;
      assert.notEqual(spent.outcome, 'block');
      assert.ok(Number(spent.credits_spent) > 0);

      // Idempotency: same key returns same outcome without double spend.
      const balBefore = (
        await admin.query(
          `select balance_minor from public.credit_wallets where user_id = $1 and mode = 'buyer'`,
          [buyer],
        )
      ).rows[0].balance_minor;
      const again = (
        await call(
          as,
          buyer,
          `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
          [buyer, `p97-relay-credit-${buyer}`],
        )
      ).rows[0].r;
      assert.equal(again.idempotent, true);
      const balAfter = (
        await admin.query(
          `select balance_minor from public.credit_wallets where user_id = $1 and mode = 'buyer'`,
          [buyer],
        )
      ).rows[0].balance_minor;
      assert.equal(balAfter, balBefore);

      // Per-mode isolation: vendor wallet/allowance separate.
      await admin.query(
        `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
         values ($1, 'plan_vendor_free', 2, 'vendor', now() - interval '1 hour', now() + interval '30 days', 'active')`,
        [buyer],
      );
      const vendorOk = (
        await call(
          as,
          buyer,
          `select public.consume_entitlement($1, 'vendor', 'relay_message', '{}'::jsonb, $2) as r`,
          [buyer, `p97-vendor-relay-${buyer}`],
        )
      ).rows[0].r;
      assert.notEqual(vendorOk.outcome, 'block');

      // Race: two spends for last credit — only one succeeds.
      await call(as, ops, `select public.admin_grant_credits($1, 'buyer', 5, 'P97 race grant') as r`, [
        buyer,
      ]);
      // Force wallet to exactly one credit-cost unit for relay (settings default 5).
      await admin.query(
        `update public.credit_wallets set balance_minor = 5 where user_id = $1 and mode = 'buyer'`,
        [buyer],
      );
      // Exhaust remaining allowance path already over; both call spend.
      const a = call(
        as,
        buyer,
        `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
        [buyer, `p97-race-a-${buyer}`],
      );
      const b = call(
        as,
        buyer,
        `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
        [buyer, `p97-race-b-${buyer}`],
      );
      const [ra, rb] = await Promise.all([a, b]);
      const outcomes = [ra.rows[0].r.outcome, rb.rows[0].r.outcome];
      const blocks = outcomes.filter((o) => o === 'block').length;
      const allows = outcomes.filter((o) => o === 'allow' || o === 'warn').length;
      assert.equal(allows, 1);
      assert.equal(blocks, 1);
    },
  },
  {
    name: 'quote_submit is rate-limited only (not metered as usage allowance)',
    async run({ admin, as }) {
      const vendorUser = await newUser(admin, 'P97 Vendor');
      await admin.query(
        `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
         values ($1, 'plan_vendor_free', 2, 'vendor', now() - interval '1 hour', now() + interval '30 days', 'active')`,
        [vendorUser],
      );
      const res = (
        await call(
          as,
          vendorUser,
          `select public.consume_entitlement($1, 'vendor', 'quote_submit', '{}'::jsonb, $2) as r`,
          [vendorUser, `p97-quote-${vendorUser}`],
        )
      ).rows[0].r;
      assert.equal(res.outcome, 'allow');
      const usage = (
        await admin.query(
          `select count(*)::int as n from public.usage_events where user_id = $1 and action = 'quote_submit'`,
          [vendorUser],
        )
      ).rows[0].n;
      assert.equal(usage, 0);
    },
  },
];
