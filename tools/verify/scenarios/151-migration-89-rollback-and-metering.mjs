import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'Migration 89: the metering wrapper changes nothing but its exemption, and the rollback works';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const up = readFileSync(join(repo, 'supabase', 'migrations', '20261211000089_whatsapp_active_chat.sql'), 'utf8');
const down = readFileSync(join(repo, 'supabase', 'rollbacks', '20261211000089_whatsapp_active_chat.down.sql'), 'utf8');

const WRAPPED = 'public.consume_entitlement_or_raise(uuid, text, text, jsonb, text)';
const ORIGINAL = 'public.consume_entitlement_or_raise_pre89(uuid, text, text, jsonb, text)';

const describeFn = async (admin, signature) =>
  (await admin.query(
    `select pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as result, p.prosecdef as definer,
            p.proconfig as config, l.lanname as language, p.provolatile as volatility,
            has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('service_role', p.oid, 'execute') as service_role,
            pg_get_functiondef(p.oid) as source
       from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = $1::regprocedure`,
    [signature],
  )).rows[0];

/** One call of the metering function as a Supabase caller; the exemption switch is on only when asked. */
const meter = (as, caller, { user, mode, action, switchOn, key = null, context = {} }) =>
  as(caller, async (c) => {
    if (switchOn) await c.query("select set_config('askalert.wa_reply_unmetered', 'on', true)");
    return (await c.query('select public.consume_entitlement_or_raise($1, $2, $3, $4::jsonb, $5) as r', [user, mode, action, JSON.stringify(context), key])).rows[0].r;
  });

const limits = async (admin, plan) => (await admin.query('select limits from public.plan_versions where plan_id = $1', [plan])).rows[0].limits;
const setLimit = (admin, plan, key, value) =>
  admin.query('update public.plan_versions set limits = jsonb_set(limits, $2::text[], $3::jsonb) where plan_id = $1', [plan, `{${key}}`, String(value)]);

export const tests = [
  {
    name: 'the wrapper has the same arguments, defaults, result, language, security and caller rights as the function it wraps',
    async run({ admin }) {
      const wrapper = await describeFn(admin, WRAPPED);
      const original = await describeFn(admin, ORIGINAL);
      assert.equal(wrapper.args, "p_user_id uuid, p_mode text, p_action text, p_context jsonb DEFAULT '{}'::jsonb, p_idempotency_key text DEFAULT NULL::text");
      assert.equal(wrapper.args, original.args);
      assert.equal(wrapper.result, 'jsonb');
      assert.equal(wrapper.result, original.result);
      assert.equal(wrapper.definer, original.definer);
      assert.equal(wrapper.definer, true);
      assert.deepEqual(wrapper.config, original.config);
      assert.equal(wrapper.language, original.language);
      assert.equal(wrapper.volatility, original.volatility);
      // The same callers as before the migration: signed-in users and the service role, not anonymous.
      assert.deepEqual([wrapper.authenticated, wrapper.anon, wrapper.service_role], [true, false, true]);
      // The original is reachable only by the wrapper's owner and the service role.
      assert.deepEqual([original.authenticated, original.anon, original.service_role], [false, false, true]);
      // Everything that is not the exemption goes to the original with all five arguments.
      assert.match(wrapper.source, /return public\.consume_entitlement_or_raise_pre89\(p_user_id, p_mode, p_action, p_context, p_idempotency_key\)/);
    },
  },
  {
    name: 'existing metered actions are still metered; only a vendor WhatsApp relay from the service role is exempt',
    async run({ admin, as }) {
      const w = await world(admin, as);
      const vendor = w.vendor.userId;
      const service = { role: 'service_role' };
      const saved = { vendor: await limits(admin, 'plan_vendor_free'), buyer: await limits(admin, 'plan_buyer_free') };
      try {
        await setLimit(admin, 'plan_vendor_free', 'chatMessages', 0);
        await setLimit(admin, 'plan_vendor_free', 'leadAlertsPerMonth', 0);
        await setLimit(admin, 'plan_buyer_free', 'relayedMessages', 0);

        // Switch off: a vendor with no allowance is stopped, on both actions, exactly as before the migration.
        await assert.rejects(() => meter(as, service, { user: vendor, mode: 'vendor', action: 'relay_message' }), /plan_limit_reached/);
        await assert.rejects(() => meter(as, service, { user: vendor, mode: 'vendor', action: 'send_whatsapp_service' }), /plan_limit_reached/);
        // Switch on, from the service role, vendor, those two actions: allowed and marked unmetered.
        for (const action of ['relay_message', 'send_whatsapp_service']) {
          const r = await meter(as, service, { user: vendor, mode: 'vendor', action, switchOn: true });
          assert.deepEqual([r.outcome, r.unmetered], ['allow', true], action);
        }
        // Switch on, but any other vendor action: still metered.
        await assert.rejects(() => meter(as, service, { user: vendor, mode: 'vendor', action: 'whatsapp_lead_alert', switchOn: true }), /plan_limit_reached/);
        // Switch on, but a buyer: still metered.
        await assert.rejects(() => meter(as, service, { user: w.buyer, mode: 'buyer', action: 'relay_message', switchOn: true }), /plan_limit_reached/);
        // Switch on, but a signed-in user rather than the service role: still metered.
        await assert.rejects(() => meter(as, { role: 'authenticated', sub: vendor }, { user: vendor, mode: 'vendor', action: 'relay_message', switchOn: true }), /plan_limit_reached/);
        // The delivery leg of a buyer's message to the vendor (its own key and context): exempt. Without them, metered.
        const leg = { user: vendor, mode: 'vendor', action: 'send_whatsapp_service', key: 'relay_notify_wa:abc', context: { relay: true } };
        assert.equal((await meter(as, { role: 'authenticated', sub: w.buyer }, leg)).unmetered, true);
        await assert.rejects(() => meter(as, service, { ...leg, context: {} }), /plan_limit_reached/);
        await assert.rejects(() => meter(as, service, { ...leg, key: 'other:abc' }), /plan_limit_reached/);
        await assert.rejects(() => meter(as, service, { ...leg, mode: 'buyer', user: w.buyer }), /plan_limit_reached/);
        // A normal allowance is counted, not exempted.
        await setLimit(admin, 'plan_vendor_free', 'chatMessages', 60);
        const counted = await meter(as, service, { user: vendor, mode: 'vendor', action: 'relay_message' });
        assert.equal(counted.outcome, 'allow');
        assert.ok(!('unmetered' in counted), 'an ordinary send is counted, not marked unmetered');
      } finally {
        await admin.query('update public.plan_versions set limits = $2::jsonb where plan_id = $1', ['plan_vendor_free', JSON.stringify(saved.vendor)]);
        await admin.query('update public.plan_versions set limits = $2::jsonb where plan_id = $1', ['plan_buyer_free', JSON.stringify(saved.buyer)]);
      }
    },
  },
  {
    name: 'the rollback runs cleanly, puts the earlier functions and constraint back, and the migration applies again after it',
    async run({ admin, as }) {
      const w = await world(admin, as);
      const asked = (kind) => as({ role: 'service_role' }, (c) => c.query("select public.whatsapp_pending_set($1, $2, '{}'::jsonb, 5) as r", [w.identityId, kind]));
      assert.equal((await asked('relay_reply')).rows[0].r.ok, true);

      await admin.query(down);

      // Back to the earlier state: wrapper and chat tables gone, original metering function in place, earlier pending kinds only.
      assert.equal((await admin.query("select to_regprocedure('public.consume_entitlement_or_raise_pre89(uuid, text, text, jsonb, text)') as f")).rows[0].f, null);
      assert.equal((await admin.query("select to_regclass('public.whatsapp_active_chat') as t, to_regclass('public.whatsapp_inbound_outcomes') as o")).rows[0].t, null);
      assert.equal((await admin.query("select to_regprocedure('public.whatsapp_flow_yields(uuid)') as f")).rows[0].f, null);
      const restored = await describeFn(admin, WRAPPED);
      assert.doesNotMatch(restored.source, /wa_reply_unmetered/);
      await assert.rejects(() => asked('relay_reply'), /invalid_pending_kind/);
      assert.equal((await asked('bank_input')).rows[0].r.ok, true);
      assert.equal((await admin.query("select 1 from pg_proc where proname = 'dead_letter_askalert_job_pre89'")).rowCount, 0);

      // And it applies again, as the real push would, and everything is back.
      await admin.query(up);
      assert.ok((await admin.query("select to_regclass('public.whatsapp_active_chat') as t")).rows[0].t);
      assert.match((await describeFn(admin, WRAPPED)).source, /wa_reply_unmetered/);
      assert.equal((await asked('relay_reply')).rows[0].r.ok, true);
      assert.ok((await admin.query("select to_regprocedure('public.whatsapp_flow_yields(uuid)') as f")).rows[0].f);
      assert.ok((await admin.query("select to_regprocedure('public.dead_letter_askalert_job_pre89(bigint, jsonb, text, integer)') as f")).rows[0].f);
    },
  },
  {
    name: 'migrations 90 and 91 roll back cleanly (labels, Ask wrappers, party names) and apply again',
    async run({ admin }) {
      const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');
      const exists = async (signature) => (await admin.query('select to_regprocedure($1) as f', [signature])).rows[0].f !== null;
      const trigger = async () => (await admin.query("select count(*)::int as n from pg_trigger where tgname = 'whatsapp_outbox_relay_label'")).rows[0].n;

      await admin.query(read('rollbacks', '20261211000091_relay_message_labels.down.sql'));
      assert.equal(await trigger(), 0);
      assert.equal(await exists('public.service_relay_ask_message_pre91(uuid, uuid, text, text, text)'), false);
      assert.equal(await exists('public.vendor_ask_question_pre91(uuid, uuid, text)'), false);
      // The originals are back with their callers: the service role for the relay function, signed-in users for the in-app ask.
      const grants = (await admin.query(`select has_function_privilege('service_role', 'public.service_relay_ask_message(uuid, uuid, text, text, text)', 'execute') as relay,
                                                has_function_privilege('authenticated', 'public.vendor_ask_question(uuid, uuid, text)', 'execute') as ask`)).rows[0];
      assert.deepEqual([grants.relay, grants.ask], [true, true]);
      await admin.query(read('rollbacks', '20261211000090_whatsapp_chat_party.down.sql'));
      assert.equal(await exists('public.whatsapp_chat_party(uuid, text)'), false);
      assert.equal(await exists('public.whatsapp_chat_party_for(uuid, uuid)'), false);

      await admin.query(read('migrations', '20261211000090_whatsapp_chat_party.sql'));
      await admin.query(read('migrations', '20261211000091_relay_message_labels.sql'));
      assert.equal(await trigger(), 1);
      assert.equal(await exists('public.whatsapp_chat_party(uuid, text)'), true);
      assert.equal(await exists('public.service_relay_ask_message_pre91(uuid, uuid, text, text, text)'), true);
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
