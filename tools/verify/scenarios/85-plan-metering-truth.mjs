import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';

export const title = 'Prompt 106: plan metering truth — counts update, isolation, refusal';

function signed(userId) {
  return { role: 'authenticated', sub: userId };
}

async function call(as, userId, sql, params = []) {
  return as(signed(userId), (c) => c.query(sql, params));
}

async function newUser(admin, label) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [
    userId,
    `${userId}@p106.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, $2, $3) on conflict (id) do nothing`,
    [userId, label, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function assignPlanFor(admin, userId, planId, mode) {
  await admin.query(
    `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
     values ($1, $2, 2, $3, now() - interval '1 hour', now() + interval '30 days', 'active')
     on conflict do nothing`,
    [userId, planId, mode],
  );
}

async function getPlanState(as, userId, mode) {
  const res = await call(as, userId, `select public.get_my_plan_state($1) as s`, [mode]);
  return res.rows[0]?.s ?? null;
}

async function usageCount(admin, userId, action, mode) {
  const res = await admin.query(
    `select count(*)::int as n from public.usage_events
     where user_id = $1 and action = $2 and mode = $3
       and created_at >= date_trunc('month', timezone('utc', now()))`,
    [userId, action, mode],
  );
  return res.rows[0].n;
}

export const tests = [
  {
    name: 'buyer relay: 3 sends → usage_events count = 3 and get_my_plan_state reflects the spend',
    async run({ admin, as }) {
      const buyer = await newUser(admin, 'P106 Buyer Relay');
      await assignPlanFor(admin, buyer, 'plan_buyer_free', 'buyer');

      const stateBefore = await getPlanState(as, buyer, 'buyer');
      assert.ok(stateBefore, 'get_my_plan_state must return a row');

      const relayBefore = Number(stateBefore.usage?.relayedMessages ?? 0);

      for (let i = 0; i < 3; i += 1) {
        const res = await call(
          as,
          buyer,
          `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
          [buyer, `p106-relay-${buyer}-${i}`],
        );
        assert.notEqual(res.rows[0].r.outcome, 'block', `relay ${i} must not block`);
      }

      const count = await usageCount(admin, buyer, 'relay_message', 'buyer');
      assert.equal(count, relayBefore + 3, 'exactly 3 new usage_events rows for buyer relay');

      const stateAfter = await getPlanState(as, buyer, 'buyer');
      const relayAfter = Number(stateAfter.usage?.relayedMessages ?? 0);
      assert.equal(relayAfter, relayBefore + 3, 'get_my_plan_state.usage.relayedMessages must reflect 3 sends');
    },
  },
  {
    name: 'vendor chat: 2 sends → usage_events count = 2 and plan state updates',
    async run({ admin, as }) {
      const vendor = await newUser(admin, 'P106 Vendor Chat');
      await assignPlanFor(admin, vendor, 'plan_vendor_free', 'vendor');

      const stateBefore = await getPlanState(as, vendor, 'vendor');
      assert.ok(stateBefore, 'vendor get_my_plan_state must return a row');
      const chatBefore = Number(stateBefore.usage?.chatMessages ?? 0);

      for (let i = 0; i < 2; i += 1) {
        const res = await call(
          as,
          vendor,
          `select public.consume_entitlement($1, 'vendor', 'relay_message', '{}'::jsonb, $2) as r`,
          [vendor, `p106-vchat-${vendor}-${i}`],
        );
        assert.notEqual(res.rows[0].r.outcome, 'block', `vendor chat ${i} must not block`);
      }

      const count = await usageCount(admin, vendor, 'relay_message', 'vendor');
      assert.equal(count, chatBefore + 2, 'exactly 2 new usage_events for vendor chat');

      const stateAfter = await getPlanState(as, vendor, 'vendor');
      const chatAfter = Number(stateAfter.usage?.chatMessages ?? 0);
      assert.equal(chatAfter, chatBefore + 2, 'vendor plan state must reflect 2 sends');
    },
  },
  {
    name: 'idempotency: same key does not double-count in usage_events or plan state',
    async run({ admin, as }) {
      const buyer = await newUser(admin, 'P106 Idempotent');
      await assignPlanFor(admin, buyer, 'plan_buyer_free', 'buyer');

      const key = `p106-idem-${buyer}`;

      // First call
      await call(
        as,
        buyer,
        `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
        [buyer, key],
      );

      const countAfterFirst = await usageCount(admin, buyer, 'relay_message', 'buyer');
      assert.equal(countAfterFirst, 1, 'first call: 1 usage_event');

      // Repeat with same key
      const again = await call(
        as,
        buyer,
        `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
        [buyer, key],
      );
      assert.equal(again.rows[0].r.idempotent, true, 'second call must be idempotent');

      const countAfterRepeat = await usageCount(admin, buyer, 'relay_message', 'buyer');
      assert.equal(countAfterRepeat, 1, 'idempotent replay must not add a second usage_event');
    },
  },
  {
    name: 'exhaust allowance → next consume blocks, no extra usage_event written',
    async run({ admin, as }) {
      const buyer = await newUser(admin, 'P106 Exhaust');
      await assignPlanFor(admin, buyer, 'plan_buyer_free', 'buyer');

      // Find relay limit for the free plan.
      const limits = (
        await admin.query(
          `select limits from public.plan_versions where plan_id = 'plan_buyer_free' order by version desc limit 1`,
        )
      ).rows[0]?.limits;
      assert.ok(limits, 'plan_buyer_free must have a plan_version row');
      const relayLimit = Number(limits.relayedMessages ?? 30);

      // Burn to the limit.
      for (let i = 0; i < relayLimit; i += 1) {
        await call(
          as,
          buyer,
          `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
          [buyer, `p106-exhaust-${buyer}-${i}`],
        );
      }

      const countAtLimit = await usageCount(admin, buyer, 'relay_message', 'buyer');
      assert.equal(countAtLimit, relayLimit, 'exactly relayLimit rows at exhaustion');

      // Next call must block.
      const blocked = await call(
        as,
        buyer,
        `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
        [buyer, `p106-exhaust-over-${buyer}`],
      );
      assert.equal(blocked.rows[0].r.outcome, 'block', 'over-limit call must be blocked');

      // No extra event row.
      const countAfterBlock = await usageCount(admin, buyer, 'relay_message', 'buyer');
      assert.equal(countAfterBlock, relayLimit, 'blocked call must not write a usage_event');
    },
  },
  {
    name: 'dual-mode isolation: buyer sends do not alter vendor counters',
    async run({ admin, as }) {
      const user = await newUser(admin, 'P106 Dual Mode');
      await assignPlanFor(admin, user, 'plan_buyer_free', 'buyer');
      await assignPlanFor(admin, user, 'plan_vendor_free', 'vendor');

      const vendorCountBefore = await usageCount(admin, user, 'relay_message', 'vendor');

      // Three buyer sends.
      for (let i = 0; i < 3; i += 1) {
        await call(
          as,
          user,
          `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
          [user, `p106-dual-buyer-${user}-${i}`],
        );
      }

      const buyerCount = await usageCount(admin, user, 'relay_message', 'buyer');
      assert.equal(buyerCount, 3, 'buyer mode must have 3 usage events');

      const vendorCountAfter = await usageCount(admin, user, 'relay_message', 'vendor');
      assert.equal(vendorCountAfter, vendorCountBefore, 'vendor mode counter must be unchanged');

      // Verify plan states separately reflect correct counts.
      const buyerState = await getPlanState(as, user, 'buyer');
      const vendorState = await getPlanState(as, user, 'vendor');
      assert.equal(Number(buyerState?.usage?.relayedMessages ?? 0), 3, 'buyer state used=3');
      assert.equal(
        Number(vendorState?.usage?.chatMessages ?? 0),
        vendorCountBefore,
        'vendor state unchanged',
      );
    },
  },
];
