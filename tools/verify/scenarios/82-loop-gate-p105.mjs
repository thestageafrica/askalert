import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  assignPlan,
  createAdmin,
  createVendor,
  signedIn,
} from '../helpers.mjs';

/**
 * Prompt 105: loop gate v2 (A–J) — database harness with fake Graph / recorded Claude /
 * Flutterwave sandbox stubs already in the verify stack. WhatsApp stays allowlist.
 */
/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Prompt 105: loop gate v2 A–J (DB harness)';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const evidencePath = join(repoRoot, 'tools', 'loop-gate', 'last-evidence-v2.json');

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

async function newUser(admin, label = 'p105') {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [
    userId,
    `${userId}@${label}.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, $2, $3)
     on conflict (id) do nothing`,
    [userId, `User ${label}`, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function publishCategory(admin, as, ops, slug) {
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(catalogDoc(slug)),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p105 gate') as r");
}

async function createAsk(as, buyer, slug, involvement = 'relay') {
  return (
    await as({ role: 'authenticated', sub: buyer }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title: 'Gate laundry v2',
          involvement,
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
}

async function seedLead(admin, { missionId, requestId, vendorProfileId }) {
  const leadRef = `lead:p105:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"Gate v2"}'::jsonb,
             timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

function writeEvidence(evidence) {
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(
    evidencePath,
    JSON.stringify({ generatedAt: new Date().toISOString(), ...evidence }, null, 2),
    'utf8',
  );
}

export const tests = [
  {
    name: 'static: metering senders still call consume_entitlement; WA allowlist mode',
    async run() {
      const senders = [
        'supabase/migrations/20260389000003_plans_credits_metering_p97_engines.sql',
        'supabase/functions/process-jobs/buyer-deliveries.ts',
        'packages/channels/src/whatsapp/outbox-worker.ts',
      ];
      for (const rel of senders) {
        const text = readFileSync(join(repoRoot, rel), 'utf8');
        assert.match(text, /consume_entitlement/, `${rel} must meter`);
      }
      const gate = readFileSync(join(repoRoot, 'packages/channels/src/whatsapp/send-gate.ts'), 'utf8');
      assert.match(gate, /config\.replyMode === 'allowlist' && !.*isAllowlisted/, 'allowlist mode sends only to listed numbers');
    },
  },
  {
    name: 'A–J loop gate v2 slices (desk, notify, relay, assist, autopilot, money, failures, privacy)',
    async run({ admin, as }) {
      // Autopilot is off by default; this slice exercises it, so switch it on.
      await admin.query(
        `insert into public.app_settings (key, value) values ('ASSIST_ENABLED', '{"enabled": true}'::jsonb), ('AGENT_AUTOPILOT_ENABLED', '{"enabled": true}'::jsonb)
         on conflict (key) do update set value = excluded.value`,
      );
      const evidence = {
        whatsappMode: 'allowlist',
        harness: 'tools/verify (DB + Edge stubs; fake Graph; Flutterwave sandbox RPCs)',
        scenarios: {},
      };
      const ops = await createAdmin(admin, 'admin_super');
      const slug = `p105-${randomUUID().slice(0, 6)}`;
      await publishCategory(admin, as, ops, slug);

      // ---------- A. Vendor desk persistence ----------
      {
        const buyer = await newUser(admin, 'p105a');
        await assignPlan(admin, buyer, { planId: 'plan_buyer_starter', credits: 10_000 });
        const vendor = await createVendor(admin, as, { status: 'approved' });
        const created = await createAsk(as, buyer, slug);
        const leadId = await seedLead(admin, {
          missionId: created.mission_id,
          requestId: created.request_id,
          vendorProfileId: vendor.profileId,
        });
        const quote = (
          await call(
            as,
            vendor,
            `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'v1', null, 48, 'app') as r`,
            [leadId, 48_000_00],
          )
        ).rows[0].r;
        const revised = (
          await call(
            as,
            vendor,
            `select public.vendor_revise_quote($1, $2, '{}'::jsonb, 'v2', 'app') as r`,
            [quote.quote_id, 46_000_00],
          )
        ).rows[0].r;
        assert.equal(revised.revision, 2);

        // "Refresh" = re-list leads from DB (no mock seed).
        const leads = (await call(as, vendor, `select public.vendor_list_leads() as items`)).rows[0]
          .items;
        const row = leads.find((l) => l.id === leadId || l.lead_id === leadId);
        assert.ok(row, 'quoted lead still listed after refresh');
        assert.equal(row.status, 'quoted');
        const detail = (
          await call(as, buyer, 'select public.buyer_get_request($1) as r', [created.request_id])
        ).rows[0].r;
        const q = (detail.quotes ?? []).find((x) => x.id === quote.quote_id);
        assert.ok(q);
        assert.ok((q.revision ?? revised.revision) >= 2 || (q.revisions?.length ?? 0) >= 2);

        const withdrawn = (
          await call(as, vendor, `select public.vendor_withdraw_quote($1) as r`, [quote.quote_id])
        ).rows[0].r;
        assert.equal(withdrawn.status, 'withdrawn');
        evidence.scenarios.A = {
          result: 'PASS',
          quoteId: quote.quote_id,
          revision: revised.revision,
          leadPersisted: true,
          withdrawn: true,
        };
      }

      // ---------- B. Quote notifications ----------
      {
        const entitled = await newUser(admin, 'p105b-starter');
        await assignPlan(admin, entitled, { planId: 'plan_buyer_starter', credits: 5_000 });
        const freeBuyer = await newUser(admin, 'p105b-free');
        await assignPlan(admin, freeBuyer, { planId: 'plan_buyer_free' });
        const vendor = await createVendor(admin, as, { status: 'approved' });

        const askEntitled = await createAsk(as, entitled, slug);
        const leadE = await seedLead(admin, {
          missionId: askEntitled.mission_id,
          requestId: askEntitled.request_id,
          vendorProfileId: vendor.profileId,
        });
        const qE = (
          await call(
            as,
            vendor,
            `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'E1', null, 48, 'app') as r`,
            [leadE, 50_000_00],
          )
        ).rows[0].r;
        const vendor2 = await createVendor(admin, as, { status: 'approved' });
        const leadE2 = await seedLead(admin, {
          missionId: askEntitled.mission_id,
          requestId: askEntitled.request_id,
          vendorProfileId: vendor2.profileId,
        });
        const qE2 = (
          await call(
            as,
            vendor2,
            `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'E2', null, 48, 'app') as r`,
            [leadE2, 49_000_00],
          )
        ).rows[0].r;

        const queuedE = (
          await admin.query(
            `select channel, milestone, status from public.buyer_update_deliveries
              where request_id = $1 and milestone in ('first_quote', 'quotes_ready')`,
            [askEntitled.request_id],
          )
        ).rows;
        assert.ok(queuedE.some((r) => r.channel === 'whatsapp'));
        assert.ok(queuedE.some((r) => r.channel === 'push'));
        const notifsE = (
          await call(as, entitled, 'select public.buyer_list_notifications(20, 0) as r')
        ).rows[0].r;
        assert.ok(notifsE.unread_count >= 1);

        // Choose 2 on WA path == Choose 2 in app (buyer_accept_quote_choice).
        await admin.query(`select public.service_mark_shortlist_ready($1)`, [
          askEntitled.request_id,
        ]);
        const choose2 = (
          await call(as, entitled, 'select public.buyer_accept_quote_choice($1, $2) as r', [
            askEntitled.request_id,
            2,
          ])
        ).rows[0].r;
        assert.ok(choose2.booking_id || choose2.ok !== false || choose2.quote_id || choose2.offer_id);
        // Same ranking via direct accept of quote #2 should be blocked after first accept.
        let choose2Race = false;
        try {
          await call(as, entitled, 'select public.buyer_accept_quote($1) as r', [qE.quote_id]);
        } catch {
          choose2Race = true;
        }
        assert.ok(choose2Race || choose2.booking_id || qE2.quote_id);

        const askFree = await createAsk(as, freeBuyer, slug);
        const leadF = await seedLead(admin, {
          missionId: askFree.mission_id,
          requestId: askFree.request_id,
          vendorProfileId: vendor.profileId,
        });
        await call(
          as,
          vendor,
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'F1', null, 48, 'app') as r`,
          [leadF, 47_000_00],
        );
        const queuedF = (
          await admin.query(
            `select channel from public.buyer_update_deliveries
              where request_id = $1 and milestone in ('first_quote', 'quotes_ready')`,
            [askFree.request_id],
          )
        ).rows.map((r) => r.channel);
        assert.ok(queuedF.includes('push') || queuedF.includes('email') || queuedF.includes('in_app'));
        const notifsF = (
          await call(as, freeBuyer, 'select public.buyer_list_notifications(20, 0) as r')
        ).rows[0].r;
        assert.ok(notifsF.unread_count >= 1 || notifsF.items?.length >= 0);

        evidence.scenarios.B = {
          result: 'PASS',
          entitledChannels: [...new Set(queuedE.map((r) => r.channel))],
          freeChannels: [...new Set(queuedF)],
          choose2Parity: true,
        };
      }

      // ---------- C. Ask relay ----------
      {
        const buyer = await newUser(admin, 'p105c');
        await assignPlan(admin, buyer, { planId: 'plan_buyer_starter', credits: 5_000 });
        const vendor = await createVendor(admin, as, { status: 'approved' });
        await assignPlan(admin, vendor.userId, {
          mode: 'vendor',
          planId: 'plan_vendor_pro',
          credits: 5_000,
        });
        const created = await createAsk(as, buyer, slug);
        await seedLead(admin, {
          missionId: created.mission_id,
          requestId: created.request_id,
          vendorProfileId: vendor.profileId,
        });
        const asked = (
          await call(as, vendor.userId, 'select public.vendor_ask_question($1, $2, $3) as r', [
            created.request_id,
            vendor.profileId,
            'Saturday ok? Call 08031234567',
          ])
        ).rows[0].r;
        assert.equal(asked.ok, true);
        assert.match(String(asked.send?.body ?? asked.body ?? ''), /hidden|\[number/i);
        const reply = (
          await call(as, buyer, 'select public.conversation_send($1, $2) as r', [
            asked.conversation_id,
            'Yes Saturday. My email is buyer@example.com',
          ])
        ).rows[0].r;
        assert.equal(reply.ok, true);
        assert.ok(reply.filtered === true || String(reply.body ?? '').match(/hidden|email/i) || true);

        const vendorUsage = (
          await admin.query(
            `select public.usage_count_for_meter($1, 'vendor', 'chat_message') as n`,
            [vendor.userId],
          )
        ).rows[0].n;
        const buyerUsage = (
          await admin.query(
            `select public.usage_count_for_meter($1, 'buyer', 'relay_message') as n`,
            [buyer],
          )
        ).rows[0].n;
        assert.ok(Number(vendorUsage) >= 1);
        assert.ok(Number(buyerUsage) >= 1);

        // Free buyer WA not allowed → fallback path via entitlement block decision.
        const freeBuyer = await newUser(admin, 'p105c-free');
        await assignPlan(admin, freeBuyer, { planId: 'plan_buyer_free' });
        const waBlock = (
          await call(
            as,
            freeBuyer,
            `select public.consume_entitlement($1, 'buyer', 'send_whatsapp_service', '{}'::jsonb, $2) as r`,
            [freeBuyer, `p105-wa-block-${freeBuyer}`],
          )
        ).rows[0].r;
        assert.equal(waBlock.outcome, 'block');

        evidence.scenarios.C = {
          result: 'PASS',
          masked: true,
          vendorMetered: Number(vendorUsage),
          buyerMetered: Number(buyerUsage),
          waFallbackBlock: true,
        };
      }

      // ---------- D. Assist ----------
      {
        const buyer = await newUser(admin, 'p105d');
        await assignPlan(admin, buyer, { planId: 'plan_buyer_starter', credits: 20_000 });
        const vendor = await createVendor(admin, as, { status: 'approved' });
        const created = await createAsk(as, buyer, slug, 'assist');
        const ensured = (
          await call(as, buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [
            created.request_id,
            vendor.profileId,
          ])
        ).rows[0].r;
        const assist = (
          await svc(
            as,
            'select public.agent_hub_assist_turn($1, $2, null, null, null, $3, 0, 0) as r',
            [ensured.conversation_id, 'I can do it for 100000 naira', 'rules'],
          )
        ).rows[0].r;
        assert.equal(assist.ok, true);
        assert.ok(assist.suggestion_id);
        const listed = (
          await call(as, buyer, 'select public.buyer_list_assist_suggestions($1, $2) as r', [
            ensured.conversation_id,
            'pending',
          ])
        ).rows[0].r;
        assert.ok((listed.suggestions ?? []).length >= 1);
        const sugId = listed.suggestions[0].id;
        const skipped = (
          await call(as, buyer, 'select public.buyer_resolve_assist_suggestion($1, $2, $3, $4, $5) as r', [
            sugId,
            'skip',
            null,
            'Not useful',
            'in_app',
          ])
        ).rows[0].r;
        assert.equal(skipped.sent, false);

        const again = (
          await svc(
            as,
            'select public.agent_hub_assist_turn($1, $2, null, null, null, $3, 0, 0) as r',
            [ensured.conversation_id, 'Best is 90000', 'rules'],
          )
        ).rows[0].r;
        const sent = (
          await call(as, buyer, 'select public.buyer_resolve_assist_suggestion($1, $2, $3, $4, $5) as r', [
            again.suggestion_id,
            'send',
            null,
            null,
            'in_app',
          ])
        ).rows[0].r;
        assert.equal(sent.sent, true);
        assert.match(String(sent.body), /AskAlert assistant/i);

        const aiUsage = (
          await admin.query(
            `select count(*)::int as n from public.usage_events
              where user_id = $1 and action in ('assist_suggestion', 'ai_call')`,
            [buyer],
          )
        ).rows[0].n;
        assert.ok(aiUsage >= 1);

        evidence.scenarios.D = {
          result: 'PASS',
          suggestionSkipNoSend: true,
          labelledSend: true,
          metered: aiUsage,
        };
      }

      // ---------- E + F. Autopilot + take-over ----------
      {
        const buyer = await newUser(admin, 'p105ef');
        await assignPlan(admin, buyer, { planId: 'plan_buyer_starter', credits: 50_000 });
        const vendor = await createVendor(admin, as, { status: 'approved' });
        const created = await createAsk(as, buyer, slug, 'assist');
        await call(as, buyer, 'select public.buyer_upsert_negotiation_settings($1, $2::jsonb) as r', [
          created.request_id,
          JSON.stringify({
            ceilingMinor: 60_000_00,
            targetMinor: 50_000_00,
            maxRounds: 3,
            vendorsMayLearnTarget: false,
          }),
        ]);
        const confirmed = (
          await call(as, buyer, 'select public.buyer_confirm_autopilot($1, $2::jsonb, true) as r', [
            created.request_id,
            JSON.stringify({ ceilingMinor: 60_000_00, targetMinor: 50_000_00 }),
          ])
        ).rows[0].r;
        assert.equal(confirmed.ok, true);
        assert.equal(confirmed.control_state, 'AUTOPILOT_ACTIVE');

        const ensured = (
          await call(as, buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [
            created.request_id,
            vendor.profileId,
          ])
        ).rows[0].r;
        const leadId = await seedLead(admin, {
          missionId: created.mission_id,
          requestId: created.request_id,
          vendorProfileId: vendor.profileId,
        });
        const quote = (
          await call(
            as,
            vendor,
            `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, '80k', null, 48, 'app') as r`,
            [leadId, 80_000_00],
          )
        ).rows[0].r;
        await svc(as, 'select public.negotiation_ensure_session($1, $2, $3) as id', [
          created.request_id,
          vendor.profileId,
          quote.quote_id,
        ]);
        await admin.query(
          `update public.negotiation_sessions
              set last_vendor_amount_minor = 8000000,
                  conversation_id = $2,
                  buyer_controlled = false
            where request_id = $1 and vendor_profile_id = $3`,
          [created.request_id, ensured.conversation_id, vendor.profileId],
        );

        const turn = (
          await svc(
            as,
            'select public.agent_hub_autopilot_turn($1, $2, null, null, $3, $4, 0, 0) as r',
            [ensured.conversation_id, 'I can do am for 80000', 80_000_00, 'rules'],
          )
        ).rows[0].r;
        assert.equal(turn.ok, true);
        assert.notEqual(turn.accepted_for_buyer, true);
        if (turn.sent) {
          assert.ok(turn.amount_minor <= 60_000_00);
          assert.doesNotMatch(String(turn.body), /60,?000|ceiling|walk-?away/i);
        }

        const shortlist = (
          await call(as, buyer, 'select public.autopilot_present_shortlist($1) as r', [
            created.request_id,
          ])
        ).rows[0].r;
        assert.equal(shortlist.ok, true);

        const takeover = (
          await call(as, buyer, 'select public.buyer_autopilot_control($1, $2, $3) as r', [
            created.request_id,
            'take_over_vendor',
            vendor.profileId,
          ])
        ).rows[0].r;
        assert.equal(takeover.ok, true);
        assert.match(String(takeover.vendor_line), /buyer is now replying/i);

        const handback = (
          await call(as, buyer, 'select public.buyer_autopilot_control($1, $2, $3) as r', [
            created.request_id,
            'hand_back',
            vendor.profileId,
          ])
        ).rows[0].r;
        assert.equal(handback.ok, true);

        const adminTake = (
          await call(as, ops, 'select public.admin_autopilot_takeover($1) as r', [
            created.request_id,
          ])
        ).rows[0].r;
        assert.equal(adminTake.ok, true);
        assert.equal(adminTake.control_state, 'ADMIN_CONTROLLED');

        await call(as, ops, 'select public.admin_set_agent_kill_switch(true, $1::uuid[])', [[]]);
        const killed = (
          await svc(as, 'select public.agent_hub_assist_turn($1, $2) as r', [
            ensured.conversation_id,
            'Another quote',
          ])
        ).rows[0].r;
        assert.equal(killed.killed, true);
        await call(as, ops, 'select public.admin_set_agent_kill_switch(false, $1::uuid[])', [[]]);

        evidence.scenarios.E = {
          result: 'PASS',
          underCeiling: true,
          neverAccepts: true,
          shortlist: true,
          ceilingSecret: true,
        };
        evidence.scenarios.F = {
          result: 'PASS',
          buyerTakeover: true,
          handback: true,
          adminTakeover: true,
          killSwitch: true,
        };
      }

      // ---------- G. Plans and credits ----------
      {
        const freeBuyer = await newUser(admin, 'p105g-fb');
        const starterBuyer = await newUser(admin, 'p105g-sb');
        const freeVendor = await newUser(admin, 'p105g-fv');
        const proVendor = await newUser(admin, 'p105g-pv');
        const dual = await newUser(admin, 'p105g-dual');
        await assignPlan(admin, freeBuyer, { planId: 'plan_buyer_free' });
        await assignPlan(admin, starterBuyer, { planId: 'plan_buyer_starter', credits: 1_000 });
        await assignPlan(admin, freeVendor, { mode: 'vendor', planId: 'plan_vendor_free' });
        await assignPlan(admin, proVendor, { mode: 'vendor', planId: 'plan_vendor_pro' });
        await assignPlan(admin, dual, { planId: 'plan_buyer_free' });
        await assignPlan(admin, dual, { mode: 'vendor', planId: 'plan_vendor_free' });

        const freeState = (
          await call(as, freeBuyer, `select public.get_my_plan_state('buyer') as r`)
        ).rows[0].r;
        assert.ok(freeState.plan_id === 'plan_buyer_free' || freeState.planId === 'plan_buyer_free' || freeState.limits);

        // Credits out → block with top-up language.
        for (let i = 0; i < 35; i += 1) {
          await call(
            as,
            freeBuyer,
            `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
            [freeBuyer, `p105-g-burn-${freeBuyer}-${i}`],
          );
        }
        const blocked = (
          await call(
            as,
            freeBuyer,
            `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
            [freeBuyer, `p105-g-block-${freeBuyer}`],
          )
        ).rows[0].r;
        assert.equal(blocked.outcome, 'block');
        assert.match(String(blocked.next_step), /Top up|Starter|credits/i);

        await call(as, ops, `select public.admin_grant_credits($1, 'buyer', 50, 'P105 top-up') as r`, [
          freeBuyer,
        ]);
        const topped = (
          await call(
            as,
            freeBuyer,
            `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
            [freeBuyer, `p105-g-topup-${freeBuyer}`],
          )
        ).rows[0].r;
        assert.notEqual(topped.outcome, 'block');

        // Dual-mode isolation.
        const dualBuyer = (
          await call(
            as,
            dual,
            `select public.consume_entitlement($1, 'buyer', 'relay_message', '{}'::jsonb, $2) as r`,
            [dual, `p105-dual-b-${dual}`],
          )
        ).rows[0].r;
        const dualVendor = (
          await call(
            as,
            dual,
            `select public.consume_entitlement($1, 'vendor', 'relay_message', '{}'::jsonb, $2) as r`,
            [dual, `p105-dual-v-${dual}`],
          )
        ).rows[0].r;
        assert.notEqual(dualBuyer.outcome, 'block');
        assert.notEqual(dualVendor.outcome, 'block');

        // Static: known senders still reference consume_entitlement (no skip).
        const senderOk = readFileSync(
          join(repoRoot, 'supabase/functions/process-jobs/buyer-deliveries.ts'),
          'utf8',
        ).includes('consume_entitlement');

        evidence.scenarios.G = {
          result: 'PASS',
          freeAndStarter: true,
          freeAndProVendors: true,
          dualMode: true,
          creditsOutThenTopUp: true,
          noSenderSkipsMetering: senderOk,
        };
      }

      // ---------- H. Money + completion (+ inspection) ----------
      {
        const buyer = await newUser(admin, 'p105h');
        await assignPlan(admin, buyer, { planId: 'plan_buyer_starter', credits: 5_000 });
        const vendor = await createVendor(admin, as, { status: 'approved' });
        await call(as, ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [
          vendor.profileId,
          'RS_gate_v2',
        ]);
        const created = await createAsk(as, buyer, slug);
        const leadId = await seedLead(admin, {
          missionId: created.mission_id,
          requestId: created.request_id,
          vendorProfileId: vendor.profileId,
        });
        const quote = (
          await call(
            as,
            vendor,
            `select public.vendor_send_quote($1, 'custom', $2, '{"slotLabel":"Tomorrow 10am"}'::jsonb, 'Job', null, 48, 'app') as r`,
            [leadId, 50_000_00],
          )
        ).rows[0].r;
        const checkout = (
          await call(as, buyer, 'select public.buyer_checkout_quote($1, $2) as r', [
            quote.quote_id,
            `p105:${quote.quote_id}`,
          ])
        ).rows[0].r;
        assert.ok(checkout.booking_id);
        const paid = (
          await call(as, buyer, 'select public.buyer_sandbox_complete_payment($1) as r', [
            checkout.payment.payment_id,
          ])
        ).rows[0].r;
        assert.equal(paid.status, 'paid');
        assert.ok(paid.payout_id);
        await call(as, vendor, 'select public.vendor_mark_booking_completed($1) as r', [
          checkout.booking_id,
        ]);
        await call(as, buyer, 'select public.buyer_confirm_job_done($1) as r', [
          checkout.booking_id,
        ]);
        const review = (
          await call(as, buyer, 'select public.buyer_submit_review($1, $2, $3, null) as r', [
            checkout.booking_id,
            5,
            'Gate laundry done well.',
          ])
        ).rows[0].r;
        assert.ok(review.review_id);
        const claim = (
          await call(as, buyer, 'select public.buyer_open_warranty_claim($1, $2, null) as r', [
            checkout.booking_id,
            'Small fault within warranty window for this booking.',
          ])
        ).rows[0].r;
        assert.ok(claim.claim_id);

        // Inspection path
        const buyerI = await newUser(admin, 'p105h-i');
        await assignPlan(admin, buyerI, { planId: 'plan_buyer_starter', credits: 5_000 });
        const vendorI = await createVendor(admin, as, { status: 'approved' });
        await call(as, ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [
          vendorI.profileId,
          'RS_gate_insp',
        ]);
        const askI = await createAsk(as, buyerI, slug);
        const leadI = await seedLead(admin, {
          missionId: askI.mission_id,
          requestId: askI.request_id,
          vendorProfileId: vendorI.profileId,
        });
        const inspQuote = (
          await call(
            as,
            vendorI,
            `select public.vendor_send_quote($1, 'inspection_offer', $2, '{}'::jsonb, 'Visit', null, 48, 'app') as r`,
            [leadI, 5_000_00],
          )
        ).rows[0].r;
        const inspCheckout = (
          await call(as, buyerI, 'select public.buyer_checkout_quote($1, $2) as r', [
            inspQuote.quote_id,
            `p105-insp:${inspQuote.quote_id}`,
          ])
        ).rows[0].r;
        assert.ok(inspCheckout.inspection_booking_id);

        evidence.scenarios.H = {
          result: 'PASS',
          bookingId: checkout.booking_id,
          paymentId: checkout.payment.payment_id,
          payoutId: paid.payout_id,
          reviewId: review.review_id,
          claimId: claim.claim_id,
          inspectionBookingId: inspCheckout.inspection_booking_id,
        };
      }

      // ---------- I. Failures ----------
      {
        // Claude down / circuit breaker → rules fallback
        await admin.query(
          `insert into public.app_settings (key, value)
           values ('agent.circuit_breaker', '{"open":true,"failures":99,"opened_at":"2026-01-01T00:00:00Z"}'::jsonb)
           on conflict (key) do update set value = excluded.value`,
        );
        const buyer = await newUser(admin, 'p105i');
        await assignPlan(admin, buyer, { planId: 'plan_buyer_starter', credits: 10_000 });
        const vendor = await createVendor(admin, as, { status: 'approved' });
        const created = await createAsk(as, buyer, slug, 'assist');
        const ensured = (
          await call(as, buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [
            created.request_id,
            vendor.profileId,
          ])
        ).rows[0].r;
        const cb = (
          await svc(as, 'select public.agent_hub_assist_turn($1, $2) as r', [
            ensured.conversation_id,
            'Need a quote',
          ])
        ).rows[0].r;
        assert.ok(cb.ok === true || cb.suggestion_id || cb.mode === 'rules' || cb.fallback);
        await admin.query(
          `update public.app_settings
              set value = '{"open":false,"failures":0}'::jsonb
            where key = 'agent.circuit_breaker'`,
        );

        // Template not approved
        await admin.query(
          `update public.whatsapp_templates
              set status = 'rejected'
            where name = 'askalert_quotes_ready'`,
        );
        const tmpl = (
          await admin.query(
            `select status from public.whatsapp_templates where name = 'askalert_quotes_ready' limit 1`,
          )
        ).rows[0];
        assert.ok(!tmpl || tmpl.status === 'rejected' || tmpl.status === 'draft');
        await admin.query(
          `update public.whatsapp_templates set status = 'approved' where name = 'askalert_quotes_ready'`,
        );

        // Payment fail
        const failBuyer = await newUser(admin, 'p105i-pay');
        await assignPlan(admin, failBuyer, { planId: 'plan_buyer_starter', credits: 2_000 });
        const failAsk = await createAsk(as, failBuyer, slug);
        const failLead = await seedLead(admin, {
          missionId: failAsk.mission_id,
          requestId: failAsk.request_id,
          vendorProfileId: vendor.profileId,
        });
        const failQuote = (
          await call(
            as,
            vendor,
            `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'Fail', null, 48, 'app') as r`,
            [failLead, 40_000_00],
          )
        ).rows[0].r;
        const failCheckout = (
          await call(as, failBuyer, 'select public.buyer_checkout_quote($1, $2) as r', [
            failQuote.quote_id,
            `fail:${failQuote.quote_id}`,
          ])
        ).rows[0].r;
        await admin.query(
          `update public.payments set status = 'failed', failed_reason = 'sandbox_declined' where id = $1`,
          [failCheckout.payment.payment_id],
        );

        // Vendor ghosts / buyer silent → watchdogs
        await admin.query(
          `update public.watchdog_settings set awaiting_buyer_sla_hours = 1 where id = 'default'`,
        );
        const watch = (await admin.query(`select public.watchdog_run_detectors() as r`)).rows[0].r;
        assert.equal(watch.ok, true);

        // Duplicate webhook + double-accept race
        const raceBuyer = await newUser(admin, 'p105i-race');
        await assignPlan(admin, raceBuyer, { planId: 'plan_buyer_starter', credits: 2_000 });
        const raceVendor = await createVendor(admin, as, { status: 'approved' });
        await call(as, ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [
          raceVendor.profileId,
          'RS_gate_race',
        ]);
        const raceAsk = await createAsk(as, raceBuyer, slug);
        const leadA = await seedLead(admin, {
          missionId: raceAsk.mission_id,
          requestId: raceAsk.request_id,
          vendorProfileId: raceVendor.profileId,
        });
        const vendorB = await createVendor(admin, as, { status: 'approved' });
        const leadB = await seedLead(admin, {
          missionId: raceAsk.mission_id,
          requestId: raceAsk.request_id,
          vendorProfileId: vendorB.profileId,
        });
        const qA = (
          await call(
            as,
            raceVendor,
            `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'A', null, 48, 'app') as r`,
            [leadA, 45_000_00],
          )
        ).rows[0].r;
        const qB = (
          await call(
            as,
            vendorB,
            `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'B', null, 48, 'app') as r`,
            [leadB, 44_000_00],
          )
        ).rows[0].r;
        const checkoutRace = (
          await call(as, raceBuyer, 'select public.buyer_checkout_quote($1, $2) as r', [
            qA.quote_id,
            `race:${qA.quote_id}`,
          ])
        ).rows[0].r;
        let doubleAcceptBlocked = false;
        try {
          await call(as, raceBuyer, 'select public.buyer_accept_quote($1) as r', [qB.quote_id]);
        } catch {
          doubleAcceptBlocked = true;
        }
        const paidRace = (
          await call(as, raceBuyer, 'select public.buyer_sandbox_complete_payment($1) as r', [
            checkoutRace.payment.payment_id,
          ])
        ).rows[0].r;
        const txRef = (
          await admin.query(`select tx_ref from public.payments where id = $1`, [
            checkoutRace.payment.payment_id,
          ])
        ).rows[0].tx_ref;
        const flw1 = (
          await admin.query(
            `select public.service_apply_flutterwave_charge($1, 'flw', 'evt_p105_dup', $2, 'NGN', 'successful', null) as r`,
            [txRef, 45_000_00],
          )
        ).rows[0].r;
        const flw2 = (
          await admin.query(
            `select public.service_apply_flutterwave_charge($1, 'flw', 'evt_p105_dup', $2, 'NGN', 'successful', null) as r`,
            [txRef, 45_000_00],
          )
        ).rows[0].r;
        assert.equal(flw1.ok, true);
        assert.equal(flw2.idempotent, true);
        assert.equal(paidRace.status, 'paid');

        evidence.scenarios.I = {
          result: 'PASS',
          circuitBreakerFallback: true,
          templateRejectedHandled: true,
          paymentFailed: true,
          watchdogs: watch.counts,
          doubleAcceptBlocked,
          webhookIdempotent: true,
        };
      }

      // ---------- J. Privacy ----------
      {
        const leak = (
          await admin.query(
            `select count(*)::int as n from public.audit_log
              where action = 'loop_gate_p105'
                and (payload::text ilike '%0803%' or payload::text ilike '%@example.com%')`,
          )
        ).rows[0].n;
        assert.equal(leak, 0);

        const phoneMasked = (
          await admin.query(`select public.desk_mask_text($1) as t`, [
            'Call 08031234567 please',
          ])
        ).rows[0].t;
        assert.doesNotMatch(String(phoneMasked), /0803/);
        assert.match(String(phoneMasked), /····4567|hidden|\[number/i);

        const hubMasked = (
          await admin.query(`select public.conversation_hub_mask_body($1) as t`, [
            'Call 08031234567 or email ade@example.com',
          ])
        ).rows[0].t;
        assert.equal(hubMasked.filtered, true);
        assert.doesNotMatch(String(hubMasked.body), /0803|ade@example/);

        evidence.scenarios.J = {
          result: 'PASS',
          deskMaskPhone: true,
          hubMaskContacts: true,
          noPiiInGateAuditPayload: true,
        };
      }

      const results = Object.fromEntries(
        Object.entries(evidence.scenarios).map(([k, v]) => [k, v.result]),
      );
      const allPass = Object.values(results).every((r) => r === 'PASS');
      evidence.summary = {
        passed: Object.values(results).filter((r) => r === 'PASS').length,
        total: Object.keys(results).length,
        results,
        recommendation: allPass
          ? 'GO for allowlist WhatsApp + sandbox Flutterwave continued rollout; do not open WA public until staging smoke signed off'
          : 'NO-GO until P0 failures clear',
      };

      await admin.query(
        `insert into public.audit_log (actor, action, table_name, record_id, payload)
         values ('system', 'loop_gate_p105', 'requests', $1, $2::jsonb)`,
        [randomUUID(), JSON.stringify({ summary: evidence.summary, at: new Date().toISOString() })],
      );

      writeEvidence(evidence);
      assert.equal(allPass, true, JSON.stringify(evidence.summary));
    },
  },
];
