import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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

/** A SECURITY DEFINER caller running inside a signed-in request: the user's claims, the owner's rights. */
const insideRequestOf = (admin, sub) => async (_caller, fn) => {
  await admin.query('begin');
  try {
    await admin.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: 'authenticated', sub })]);
    const result = await fn(admin);
    await admin.query('commit');
    return result;
  } catch (error) {
    await admin.query('rollback');
    throw error;
  }
};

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
      // Server only since the security lockdown (migration 189): no app calls it with a user session.
      assert.deepEqual([wrapper.authenticated, wrapper.anon, wrapper.service_role], [false, false, true]);
      // The original is reachable only by the wrapper's owner and the service role.
      assert.deepEqual([original.authenticated, original.anon, original.service_role], [false, false, true]);
      // Everything that is not the exemption goes to the original with all five arguments.
      assert.match(wrapper.source, /return public\.consume_entitlement_or_raise_pre89\(p_user_id, p_mode, p_action, p_context, p_idempotency_key\)/);
    },
  },
  {
    name: 'existing metered actions are still metered; only a vendor WhatsApp relay from the service role is exempt',
    async run({ admin, as }) {
      // Without the welcome credit (migration 356), which would pay for a message past the allowance.
      const welcome = (await admin.query("select value_minor from public.price_settings where key = 'welcome_credit'")).rows[0].value_minor;
      const setWelcome = (value) => admin.query("update public.price_settings set value_minor = $1 where key = 'welcome_credit'", [value]);
      await setWelcome(0);
      const w = await world(admin, as).finally(() => setWelcome(welcome));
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
        await assert.rejects(() => meter(insideRequestOf(admin, vendor), null, { user: vendor, mode: 'vendor', action: 'relay_message', switchOn: true }), /plan_limit_reached/);
        // The delivery leg of a buyer's message to the vendor (its own key and context): exempt. Without them, metered.
        const leg = { user: vendor, mode: 'vendor', action: 'send_whatsapp_service', key: 'relay_notify_wa:abc', context: { relay: true } };
        assert.equal((await meter(insideRequestOf(admin, w.buyer), null, leg)).unmetered, true);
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
      // Migration 89 grants its old callers again; the lockdown that follows it in a real push takes that back.
      await admin.query(readFileSync(join(repo, 'supabase', 'migrations', '20261211000189_lockdown_money_identity_grants.sql'), 'utf8'));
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
      for (const lockdown of ['20261211000189_lockdown_money_identity_grants', '20261211000190_lockdown_notification_senders', '20261211000192_lockdown_remaining_functions']) {
        await admin.query(read('migrations', `${lockdown}.sql`));
      }
    },
  },
  {
    name: 'a team hold ends after 12 hours without desk activity, not before, and a team reply restarts the clock',
    async run({ admin, as }) {
      const w = await world(admin, as);
      const service = (sql, values) => as({ role: 'service_role' }, (c) => c.query(sql, values));
      const identityFor = async () => {
        const id = randomUUID();
        await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, opted_in_at) values ($1, $2, $3, now())', [id, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`, `p151-${id}`]);
        return id;
      };
      const thread = async (hoursAgo) => (await admin.query(
        `insert into public.threads (request_id, channel, status, whatsapp_identity_id, human_controlled, human_controlled_at, desk_status, needs_reply)
         values ($1, 'whatsapp', 'open', $2, true, timezone('utc', now()) - make_interval(hours => $3), 'human_active', true) returning id`,
        [`wa-pending:${randomUUID()}`, await identityFor(), hoursAgo])).rows[0].id;
      const expire = async (id) => (await service('select public.whatsapp_expire_human_hold($1, 12) as r', [id])).rows[0].r;
      const state = async (id) => (await admin.query('select human_controlled, desk_status, needs_reply from public.threads where id = $1', [id])).rows[0];

      const old = await thread(13);
      assert.equal(await expire(old), true);
      assert.deepEqual(await state(old), { human_controlled: false, desk_status: 'bot_active', needs_reply: false });
      assert.equal(await expire(old), false, 'nothing left to end');
      const fresh = await thread(11);
      assert.equal(await expire(fresh), false);
      assert.equal((await state(fresh)).human_controlled, true);
      // A reply from the team two hours ago keeps the hold open even though it began 13 hours ago.
      const active = await thread(13);
      await admin.query(
        `insert into public.messages (thread_id, sender_role, author_admin_id, channel, direction, kind, body, status, created_at)
         values ($1, 'admin', $2, 'whatsapp', 'out', 'text', 'p150 desk reply', 'sent', timezone('utc', now()) - interval '2 hours')`,
        [active, w.buyer]);
      assert.equal(await expire(active), false);
      assert.equal((await state(active)).human_controlled, true);
      await assert.rejects(() => as({ role: 'authenticated', sub: w.buyer }, (c) => c.query('select public.whatsapp_expire_human_hold($1, 12)', [active])), /service_role_only|permission denied/);
    },
  },
  {
    name: 'a lead is named for its vendor by the buyer first name and a request title without the budget; other vendors get nothing',
    async run({ admin, as }) {
      const w = await world(admin, as);
      const other = await world(admin, as);
      await admin.query("update public.profiles set display_name = 'Ada Obi' where id = $1", [w.buyer]);
      await admin.query("update public.vendor_whatsapp_links set verified_at = now() where identity_id = $1", [w.identityId]);
      await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now()) on conflict do nothing', [w.vendor.profileId, w.identityId]);
      await admin.query("update public.requests set budget_max_minor = 5000000, need_payload = jsonb_set(need_payload, '{title}', '\"Generator repair, budget 50,000 naira\"') where id = $1", [w.requestId]);
      const label = async (identity, lead) => (await as({ role: 'service_role' }, (c) => c.query('select public.whatsapp_lead_label_for($1, $2) as r', [identity, lead]))).rows[0].r;
      const mine = await label(w.identityId, w.leadId);
      assert.equal(mine.party, 'Ada');
      assert.match(mine.title, /Generator repair/);
      assert.doesNotMatch(JSON.stringify(mine), /50,000|50000|Obi/);
      assert.equal(await label(w.identityId, other.leadId), null);
    },
  },
  {
    name: 'migrations 92 and 94 roll back cleanly and apply again',
    async run({ admin }) {
      const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');
      const exists = async (signature) => (await admin.query('select to_regprocedure($1) as f', [signature])).rows[0].f !== null;
      await admin.query(read('rollbacks', '20261211000094_whatsapp_lead_label.down.sql'));
      await admin.query(read('rollbacks', '20261211000092_human_hold_expiry.down.sql'));
      assert.equal(await exists('public.whatsapp_lead_label_for(uuid, uuid)'), false);
      assert.equal(await exists('public.whatsapp_expire_human_hold(uuid, integer)'), false);
      await admin.query(read('migrations', '20261211000092_human_hold_expiry.sql'));
      await admin.query(read('migrations', '20261211000094_whatsapp_lead_label.sql'));
      assert.equal(await exists('public.whatsapp_lead_label_for(uuid, uuid)'), true);
      assert.equal(await exists('public.whatsapp_expire_human_hold(uuid, integer)'), true);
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
