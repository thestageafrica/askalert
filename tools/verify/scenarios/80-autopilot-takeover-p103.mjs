import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 103: Autopilot negotiate, take-over, hand-back, credits';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

const catalogDoc = (slug) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
});

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [
    userId,
    `${userId}@p103.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P103 Buyer', $2)
     on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  // Starter so Autopilot is allowed; grant wallet credits for AI turns.
  await admin.query(
    `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
     values ($1, 'plan_buyer_starter', 2, 'buyer', timezone('utc', now()), timezone('utc', now()) + interval '30 days', 'active')`,
    [userId],
  );
  await admin.query(
    `insert into public.credit_wallets (user_id, mode, balance_minor, currency)
     values ($1, 'buyer', 50000, 'NGN')
     on conflict (user_id, mode) do update set balance_minor = greatest(public.credit_wallets.balance_minor, 50000)`,
    [userId],
  );
  return userId;
}

async function seedAutopilotRequest(admin, as, buyerUserId) {
  // Autopilot is off by default; these tests exercise it, so switch it on.
  await admin.query(
    `insert into public.app_settings (key, value) values ('AGENT_AUTOPILOT_ENABLED', '{"enabled": true}'::jsonb)
     on conflict (key) do update set value = excluded.value`,
  );
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p103-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(catalogDoc(slug)),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p103 autopilot') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyerUserId }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title: 'Autopilot laundry',
          involvement: 'assist',
          structured: {
            typeSlug: 't1',
            items: [{ serviceSlug: 's1', quantity: 1, attributes: {} }],
          },
        }),
        40_000_00,
        60_000_00,
      ]),
    )
  ).rows[0].res;
  return { ...created, slug, ops };
}

async function seedLead(admin, { missionId, requestId, vendorProfileId }) {
  const leadRef = `lead:p103:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"Negotiate"}'::jsonb,
             timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

const FLAG_SETTINGS = JSON.stringify({ ceilingMinor: 60_000_00, targetMinor: 50_000_00 });

export const tests = [
  {
    name: 'static: Autopilot UI, agent-turn mode, migration RPCs',
    async run() {
      const chatView = readFileSync(
        join(repoRoot, 'apps/web/src/components/app/chat-view.tsx'),
        'utf8',
      );
      const controls = readFileSync(
        join(repoRoot, 'apps/web/src/components/app/autopilot-controls.tsx'),
        'utf8',
      );
      const agentTurn = readFileSync(
        join(repoRoot, 'supabase/functions/agent-turn/index.ts'),
        'utf8',
      );
      const migration = readFileSync(
        join(repoRoot, 'supabase/migrations/20260394000001_autopilot_takeover_p103.sql'),
        'utf8',
      );
      const estimateFix = readFileSync(
        join(repoRoot, 'supabase/migrations/20260396000001_fix_autopilot_estimate_volatile.sql'),
        'utf8',
      );
      const autopilotTs = readFileSync(
        join(repoRoot, 'packages/agent/src/autopilot.ts'),
        'utf8',
      );
      assert.match(chatView, /AutopilotControls|controlAutopilot/);
      assert.match(controls, /Confirm Autopilot|Hand back|Pause/);
      assert.match(agentTurn, /agent_hub_autopilot_turn/);
      assert.match(migration, /buyer_confirm_autopilot/);
      assert.match(migration, /buyer_autopilot_control/);
      assert.match(migration, /admin_autopilot_takeover/);
      assert.match(migration, /accepted_for_buyer/);
      assert.match(autopilotTs, /draftAutopilotCounter/);
      assert.doesNotMatch(migration, /ceiling_minor.*vendor.*prompt/i);
      // PostgREST runs STABLE RPCs read-only; estimate calls ensure_* (FOR UPDATE).
      assert.match(estimateFix, /buyer_estimate_autopilot_cost[\s\S]*?\bvolatile\b/i);
      assert.match(migration, /buyer_estimate_autopilot_cost[\s\S]*?\bvolatile\b/i);
    },
  },
  {
    name: 'Autopilot counters under ceiling; take-over; hand-back; never accepts',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const created = await seedAutopilotRequest(admin, as, buyer);
      const requestId = created.request_id ?? created.id;
      assert.ok(requestId);

      await call(as, buyer, 'select public.buyer_upsert_negotiation_settings($1, $2::jsonb) as r', [
        requestId,
        JSON.stringify({
          ceilingMinor: 60_000_00,
          targetMinor: 50_000_00,
          maxRounds: 3,
          vendorsMayLearnTarget: false,
        }),
      ]);

      const estimate = await call(
        as,
        buyer,
        'select public.buyer_estimate_autopilot_cost($1) as r',
        [requestId],
      );
      assert.equal(estimate.rows[0].r.ok, true);
      assert.ok(estimate.rows[0].r.estimated_credits > 0);

      const preview = await call(
        as,
        buyer,
        'select public.buyer_confirm_autopilot($1, $2::jsonb, false) as r',
        [requestId, JSON.stringify({ ceilingMinor: 60_000_00, targetMinor: 50_000_00 })],
      );
      assert.equal(preview.rows[0].r.needs_confirmation, true);

      const confirmed = await call(
        as,
        buyer,
        'select public.buyer_confirm_autopilot($1, $2::jsonb, true) as r',
        [requestId, JSON.stringify({ ceilingMinor: 60_000_00, targetMinor: 50_000_00 })],
      );
      assert.equal(
        confirmed.rows[0].r.ok,
        true,
        `confirm failed: ${JSON.stringify(confirmed.rows[0].r)}`,
      );
      assert.equal(confirmed.rows[0].r.control_state, 'AUTOPILOT_ACTIVE');

      const ensured = await call(
        as,
        buyer,
        'select public.conversation_ensure_buyer_vendor($1, $2) as r',
        [requestId, vendor.profileId],
      );
      const conversationId = ensured.rows[0].r.conversation_id;
      assert.ok(conversationId);

      const leadId = await seedLead(admin, {
        missionId: created.mission_id,
        requestId,
        vendorProfileId: vendor.profileId,
      });

      // The step from this quote lands under the ceiling. One that does not is no longer clamped to it (Finding D).
      // Seed quote amount into a negotiation session without relying on the quote trigger alone.
      const quote = (
        await call(
          as,
          vendor,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'First quote 65000', null, 48, 'app') as r`,
          [leadId, 65_000_00],
        )
      ).rows[0].r;
      assert.ok(quote.quote_id);

      await admin.query(
        `update public.negotiation_sessions
            set last_vendor_amount_minor = 6500000,
                conversation_id = $2,
                quote_id = coalesce(quote_id, $3)
          where request_id = $1 and vendor_profile_id = $4`,
        [requestId, conversationId, quote.quote_id, vendor.profileId],
      );
      // Ensure a session exists even if the quote trigger skipped.
      await svc(as, 'select public.negotiation_ensure_session($1, $2, $3) as id', [
        requestId,
        vendor.profileId,
        quote.quote_id,
      ]);
      await admin.query(
        `update public.negotiation_sessions
            set last_vendor_amount_minor = coalesce(last_vendor_amount_minor, 6500000),
                conversation_id = coalesce(conversation_id, $2),
                buyer_controlled = false
          where request_id = $1 and vendor_profile_id = $3`,
        [requestId, conversationId, vendor.profileId],
      );

      // Rules Autopilot turn (recorded / offline path).
      const turn = await svc(
        as,
        'select public.agent_hub_autopilot_turn($1, $2, null, null, $3, $4, 0, 0) as r',
        [conversationId, 'I can do am for 65000 naira abeg', 65_000_00, 'rules'],
      );
      assert.equal(turn.rows[0].r.ok, true, `turn failed: ${JSON.stringify(turn.rows[0].r)}`);
      assert.notEqual(turn.rows[0].r.accepted_for_buyer, true);
      assert.equal(
        turn.rows[0].r.sent,
        true,
        `expected Autopilot send: ${JSON.stringify(turn.rows[0].r)}`,
      );
      assert.ok(turn.rows[0].r.amount_minor <= 60_000_00);
      assert.doesNotMatch(String(turn.rows[0].r.body), /60,?000|ceiling|walk-?away/i);
      assert.match(String(turn.rows[0].r.body), /AskAlert assistant/i);

      const afterQuote = await admin.query(
        `select body from public.messages
          where conversation_id = $1 and sender_role = 'agent'
          order by created_at desc limit 5`,
        [conversationId],
      );
      assert.ok(afterQuote.rows.length >= 1, 'expected Autopilot agent message in transcript');
      for (const row of afterQuote.rows) {
        assert.doesNotMatch(String(row.body), /60,?000|ceiling|walk-?away/i);
      }

      const msgs = await call(
        as,
        vendor.userId,
        'select public.conversation_get_messages($1, $2) as r',
        [conversationId, 0],
      );
      const agentMsgs = (msgs.rows[0].r ?? []).filter((row) => row.sender_role === 'agent');
      for (const row of agentMsgs) {
        assert.doesNotMatch(String(row.body), /\b60,?000\b|walk-?away|ceiling/i);
      }

      // Vendor reply → conversation_send Autopilot hook.
      const vendorReply = await call(
        as,
        vendor.userId,
        'select public.conversation_send($1, $2) as r',
        [conversationId, 'My best na 62000'],
      );
      assert.equal(vendorReply.rows[0].r.ok, true);
      // Finding B: nothing about the buyer's Autopilot comes back to the vendor. The hook still ran: it answered.
      assert.equal(vendorReply.rows[0].r.autopilot, undefined);
      const answered = await admin.query("select count(*)::int as n from public.messages where conversation_id = $1 and sender_role = 'agent'", [conversationId]);
      assert.ok(answered.rows[0].n > afterQuote.rows.length, 'no Autopilot answer to the vendor reply');

      // Take over this vendor — neutral line.
      const takeover = await call(
        as,
        buyer,
        'select public.buyer_autopilot_control($1, $2, $3) as r',
        [requestId, 'take_over_vendor', vendor.profileId],
      );
      assert.equal(takeover.rows[0].r.ok, true, JSON.stringify(takeover.rows[0].r));
      assert.match(String(takeover.rows[0].r.vendor_line), /buyer is now replying/i);

      const afterTakeover = await call(
        as,
        vendor.userId,
        'select public.conversation_get_messages($1, $2) as r',
        [conversationId, 0],
      );
      assert.ok(
        (afterTakeover.rows[0].r ?? []).some((row) =>
          String(row.body).includes('The buyer is now replying directly'),
        ),
      );

      // Further Autopilot turns skip this vendor.
      const skipped = await svc(
        as,
        'select public.agent_hub_autopilot_turn($1, $2) as r',
        [conversationId, 'Still 70000'],
      );
      assert.equal(skipped.rows[0].r.skipped, true);

      // Hand back resumes.
      const handback = await call(
        as,
        buyer,
        'select public.buyer_autopilot_control($1, $2, $3) as r',
        [requestId, 'hand_back', vendor.profileId],
      );
      assert.equal(handback.rows[0].r.ok, true, JSON.stringify(handback.rows[0].r));

      const status = await call(as, buyer, 'select public.buyer_get_autopilot_status($1) as r', [
        requestId,
      ]);
      assert.ok(
        ['AUTOPILOT_ACTIVE', 'PAUSED'].includes(status.rows[0].r.control_state) ||
          status.rows[0].r.active === true,
        JSON.stringify(status.rows[0].r),
      );

      // Shortlist + approve path exists; Autopilot never auto-accepted.
      const shortlist = await call(as, buyer, 'select public.autopilot_present_shortlist($1) as r', [
        requestId,
      ]);
      assert.equal(shortlist.rows[0].r.ok, true);
      assert.match(String(shortlist.rows[0].r.message), /never accepts/i);
    },
  },
  {
    name: 'admin take-over; credits out stop cleanly; double accept still one deal',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const vendor2 = await createVendor(admin, as, { status: 'approved' });
      const created = await seedAutopilotRequest(admin, as, buyer);
      const requestId = created.request_id ?? created.id;

      await call(as, buyer, 'select public.buyer_confirm_autopilot($1, $2::jsonb, true) as r', [
        requestId,
        JSON.stringify({ ceilingMinor: 60_000_00, targetMinor: 45_000_00 }),
      ]);

      const ensured = await call(
        as,
        buyer,
        'select public.conversation_ensure_buyer_vendor($1, $2) as r',
        [requestId, vendor.profileId],
      );
      const conversationId = ensured.rows[0].r.conversation_id;

      // Exhaust AI allowance + wallet so the next Autopilot AI call blocks cleanly.
      await admin.query(
        `update public.credit_wallets set balance_minor = 0 where user_id = $1 and mode = 'buyer'`,
        [buyer],
      );
      for (let i = 0; i < 70; i += 1) {
        await admin.query(
          `insert into public.usage_events (user_id, mode, type, units, est_cost_minor)
           values ($1, 'buyer', 'ai_call', 1, 0)`,
          [buyer],
        );
      }

      const broke = await svc(
        as,
        'select public.agent_hub_autopilot_turn($1, $2, null, null, $3, $4, 0, 0) as r',
        [conversationId, 'Quote is 65000', 65_000_00, 'rules'],
      );
      assert.ok(
        broke.rows[0].r.budget_stop || broke.rows[0].r.stop_reason === 'credits_out',
        JSON.stringify(broke.rows[0].r),
      );
      assert.match(String(broke.rows[0].r.message ?? ''), /Assist|take over|credits/i);

      // Fresh run for admin take-over.
      const buyer2 = await newBuyer(admin);
      const created2 = await seedAutopilotRequest(admin, as, buyer2);
      const requestId2 = created2.request_id ?? created2.id;
      await call(as, buyer2, 'select public.buyer_confirm_autopilot($1, $2::jsonb, true) as r', [
        requestId2,
        JSON.stringify({ ceilingMinor: 60_000_00 }),
      ]);
      await call(
        as,
        buyer2,
        'select public.conversation_ensure_buyer_vendor($1, $2) as r',
        [requestId2, vendor2.profileId],
      );

      const adminTake = await call(
        as,
        created2.ops,
        'select public.admin_autopilot_takeover($1) as r',
        [requestId2],
      );
      assert.equal(adminTake.rows[0].r.ok, true);
      assert.equal(adminTake.rows[0].r.control_state, 'ADMIN_CONTROLLED');
      assert.match(String(adminTake.rows[0].r.label), /AskAlert team/i);

      // Double acceptance race still one deal (P86 path).
      const leadA = await seedLead(admin, {
        missionId: created2.mission_id,
        requestId: requestId2,
        vendorProfileId: vendor.profileId,
      });
      const leadB = await seedLead(admin, {
        missionId: created2.mission_id,
        requestId: requestId2,
        vendorProfileId: vendor2.profileId,
      });
      const qA = (
        await call(
          as,
          vendor,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'A', null, 48, 'app') as r`,
          [leadA, 55_000_00],
        )
      ).rows[0].r;
      const qB = (
        await call(
          as,
          vendor2,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'B', null, 48, 'app') as r`,
          [leadB, 54_000_00],
        )
      ).rows[0].r;

      // Reset admin control so buyer can approve (agree_deal checks buyer).
      await admin.query(
        `update public.autopilot_runs set control_state = 'AUTOPILOT_ACTIVE' where request_id = $1`,
        [requestId2],
      );
      await admin.query(
        `update public.conversations set status = 'open', taken_over_by = null where request_id = $1`,
        [requestId2],
      );

      const deal1 = await call(as, buyer2, 'select public.negotiation_agree_deal($1) as r', [
        qA.quote_id,
      ]);
      assert.ok(deal1.rows[0].r.deal_id || deal1.rows[0].r.ok !== false);

      let secondFailed = false;
      try {
        await call(as, buyer2, 'select public.negotiation_agree_deal($1) as r', [qB.quote_id]);
      } catch {
        secondFailed = true;
      }
      const deals = await admin.query(`select count(*)::int as n from public.deals where request_id = $1`, [
        requestId2,
      ]);
      assert.ok(deals.rows[0].n <= 1 || secondFailed, 'at most one deal per request race');
    },
  },
  {
    name: 'flag off after a run started: resume, hand-back and sends refuse; pause and stop still work; the core functions are not callable by users',
    async run({ admin, as }) {
      await admin.query(`insert into public.app_settings (key, value) values ('AGENT_AUTOPILOT_ENABLED', '{"enabled": true}'::jsonb) on conflict (key) do update set value = excluded.value`);
      const buyer = await newBuyer(admin);
      const created = await seedAutopilotRequest(admin, as, buyer);
      const requestId = created.request_id ?? created.id;
      await call(as, buyer, 'select public.buyer_upsert_negotiation_settings($1, $2::jsonb)', [requestId, FLAG_SETTINGS]);
      const started = (await call(as, buyer, 'select public.buyer_confirm_autopilot($1, $2::jsonb, true) as r', [requestId, FLAG_SETTINGS])).rows[0].r;
      assert.equal(started.ok, true, JSON.stringify(started));

      await admin.query(`insert into public.app_settings (key, value) values ('AGENT_AUTOPILOT_ENABLED', '{"enabled": false}'::jsonb) on conflict (key) do update set value = excluded.value`);
      const control = async (action) =>
        (await call(as, buyer, 'select public.buyer_autopilot_control($1, $2, null) as r', [requestId, action])).rows[0].r;

      const paused = await control('pause');
      assert.equal(paused.ok, true, 'pause still works');
      for (const action of ['resume', 'hand_back']) {
        const r = await control(action);
        assert.equal(r.code, 'autopilot_disabled', `${action} refuses`);
      }
      const stopped = await control('stop');
      assert.equal(stopped.ok, true, 'stop still works');

      await assert.rejects(
        () => call(as, buyer, 'select public.buyer_confirm_autopilot_core($1, $2::jsonb, true)', [requestId, FLAG_SETTINGS]),
        /permission denied/i,
      );
      await assert.rejects(
        () => call(as, buyer, 'select public.agent_hub_autopilot_turn_core($1, $2)', [randomUUID(), 'x']),
        /permission denied/i,
      );
    },
  },
  {
    name: 'flag on: starting works again (the switch changes nothing else)',
    async run({ admin, as }) {
      await admin.query(`insert into public.app_settings (key, value) values ('AGENT_AUTOPILOT_ENABLED', '{"enabled": true}'::jsonb) on conflict (key) do update set value = excluded.value`);
      const buyer = await newBuyer(admin);
      const created = await seedAutopilotRequest(admin, as, buyer);
      const requestId = created.request_id ?? created.id;
      await call(as, buyer, 'select public.buyer_upsert_negotiation_settings($1, $2::jsonb)', [requestId, FLAG_SETTINGS]);
      const r = (await call(as, buyer, 'select public.buyer_confirm_autopilot($1, $2::jsonb, true) as r', [requestId, FLAG_SETTINGS])).rows[0].r;
      assert.equal(r.ok, true, JSON.stringify(r));
      await admin.query(`insert into public.app_settings (key, value) values ('AGENT_AUTOPILOT_ENABLED', '{"enabled": false}'::jsonb) on conflict (key) do update set value = excluded.value`);
    },
  },
];
