import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';

export const title = 'Prompt 139: Claude plumbing: models, prices, caps, gate, breaker, call record';

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));
const setting = (admin, key, value) =>
  admin.query(
    `insert into public.app_settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value`,
    [key, JSON.stringify(value)],
  );
const BIG = { per_user_month_kobo: 999999999, per_mission_kobo: 999999999, platform_day_kobo: 999999999, alert_pct: 80 };

async function role(admin, name, extra = {}) {
  await admin.query(
    `insert into public.agent_models (role, model, fallback_model, enabled) values ($1, 'claude-test-model', null, $2)
     on conflict (role) do update set enabled = excluded.enabled`,
    [name, extra.enabled ?? true],
  );
}
const record = (as, r, outcome, extra = {}) =>
  svc(as, 'select public.service_claude_record($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,null,1) as r', [
    r, 'claude-test-model', extra.input ?? 100, extra.output ?? 50, extra.cached ?? 0, 120, outcome,
    extra.code ?? null, extra.user ?? null, extra.request ?? null,
  ]);

export const tests = [
  {
    name: 'models and prices are seeded; no model name is needed in code',
    async run({ admin }) {
      const m = await admin.query('select role, model from public.agent_models order by role');
      const roles = m.rows.map((r) => r.role);
      for (const r of ['intake_interpreter', 'buyer_concierge', 'vendor_liaison', 'negotiator', 'assist', 'summariser', 'moderator', 'quote_parser']) {
        assert.ok(roles.includes(r), `${r} is configured`);
      }
      const p = await admin.query('select model, input_usd_per_mtok::float as i, output_usd_per_mtok::float as o, confirmed from public.agent_model_prices order by model');
      const by = Object.fromEntries(p.rows.map((r) => [r.model, r]));
      assert.deepEqual([by['claude-haiku-5-5'].i, by['claude-haiku-5-5'].o], [0.1, 0.5], 'real Haiku prices (migration 71)');
      assert.deepEqual([by['claude-sonnet-5-5'].i, by['claude-sonnet-5-5'].o], [2, 10], 'real Sonnet prices (migration 71)');
      assert.ok(by['claude-haiku-5-5'].confirmed && by['claude-sonnet-5-5'].confirmed);
      const m2 = await admin.query('select role, model, fallback_model from public.agent_models');
      const by2 = Object.fromEntries(m2.rows.map((r) => [r.role, r]));
      for (const r of ['buyer_concierge', 'assist']) assert.deepEqual([by2[r].model, by2[r].fallback_model], ['claude-haiku-5-5', 'claude-sonnet-5-5'], `${r} (migration 72)`);
      for (const r of ['vendor_liaison', 'negotiator']) assert.deepEqual([by2[r].model, by2[r].fallback_model], ['claude-sonnet-5-5', 'claude-haiku-5-5'], `${r} (migration 72)`);
      assert.deepEqual([by2.intake_interpreter.model, by2.intake_interpreter.fallback_model], ['claude-sonnet-5-5', 'claude-haiku-5-5'], 'intake_interpreter (migration 76: Haiku read a vendor price as a budget)');
      assert.deepEqual([by2.moderator.model, by2.moderator.fallback_model], ['claude-sonnet-5-5', null], 'moderator (migration 79: Sonnet, no fallback)');
      for (const r of ['summariser', 'quote_parser']) assert.equal(by2[r].model, 'claude-haiku-5-5', `${r} untouched`);
    },
  },
  {
    name: 'cost in kobo is computed from the price table and the rate, and the record stores no text',
    async run({ admin, as }) {
      await setting(admin, 'agent.spend_caps', BIG);
      await setting(admin, 'agent.fx', { usd_ngn: 1000, confirmed: true });
      await admin.query(
        `insert into public.agent_model_prices (model, input_usd_per_mtok, output_usd_per_mtok, cached_input_usd_per_mtok, confirmed)
         values ('claude-test-model', 10, 50, 1, true) on conflict (model) do update set
         input_usd_per_mtok = 10, output_usd_per_mtok = 50, cached_input_usd_per_mtok = 1, confirmed = true`,
      );
      await role(admin, 'test_cost');
      const user = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [user, `${user}@c139.test`]);
      const r = (await record(as, 'test_cost', 'ok', { input: 1000, output: 500, cached: 200, user, request: 'req-cost' })).rows[0].r;
      assert.equal(r.cost_kobo, 3320, '(800 x 10 + 200 x 1 + 500 x 50) / 1e6 dollars x 1000 x 100');
      assert.equal(r.price_confirmed, true);
      const ev = await admin.query("select est_cost_minor from public.usage_events where user_id = $1 and type = 'claude_call'", [user]);
      assert.equal(ev.rows[0].est_cost_minor, 3320, 'a usage_event carries the same cost');
      const cols = await admin.query(
        `select column_name from information_schema.columns where table_name = 'ai_call_log'`,
      );
      assert.ok(!cols.rows.some((c) => /prompt|message|text|body|content/.test(c.column_name)), 'no column can hold text');
    },
  },
  {
    name: 'the gate refuses on the kill switch, a disabled role, and each cap',
    async run({ admin, as }) {
      await setting(admin, 'agent.spend_caps', BIG);
      await role(admin, 'test_gate');
      assert.equal((await svc(as, "select public.service_claude_gate('test_gate') as g")).rows[0].g.allowed, true);

      await role(admin, 'test_gate', { enabled: false });
      assert.equal((await svc(as, "select public.service_claude_gate('test_gate') as g")).rows[0].g.reason, 'role_disabled');
      await role(admin, 'test_gate');

      assert.equal((await svc(as, "select public.service_claude_gate('no_such_role') as g")).rows[0].g.reason, 'no_model');

      const user = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [user, `${user}@c139.test`]);
      await record(as, 'test_gate', 'ok', { input: 1000, output: 500, user, request: 'req-gate' });
      await setting(admin, 'agent.spend_caps', { ...BIG, per_user_month_kobo: 1 });
      const g = (await svc(as, "select public.service_claude_gate('test_gate', $1, null) as g", [user])).rows[0].g;
      assert.equal(g.reason, 'cap_user');
      await setting(admin, 'agent.spend_caps', { ...BIG, per_mission_kobo: 1 });
      assert.equal((await svc(as, "select public.service_claude_gate('test_gate', null, 'req-gate') as g")).rows[0].g.reason, 'cap_mission');
      await setting(admin, 'agent.spend_caps', { ...BIG, platform_day_kobo: 1 });
      assert.equal((await svc(as, "select public.service_claude_gate('test_gate') as g")).rows[0].g.reason, 'cap_platform');
      await setting(admin, 'agent.spend_caps', BIG);

      await setting(admin, 'agent.kill_switch', { enabled: true, conversationIds: [] });
      assert.equal((await svc(as, "select public.service_claude_gate('test_gate') as g")).rows[0].g.reason, 'kill_switch');
      await setting(admin, 'agent.kill_switch', { enabled: false, conversationIds: [] });
    },
  },
  {
    name: 'the circuit breaker is per role: three failures open it, other roles stay open for business, a success closes it',
    async run({ admin, as }) {
      await setting(admin, 'agent.spend_caps', BIG);
      await role(admin, 'test_breaker_a');
      await role(admin, 'test_breaker_b');
      for (let i = 0; i < 3; i += 1) await record(as, 'test_breaker_a', 'timeout', { code: 'timeout' });
      assert.equal((await svc(as, "select public.service_claude_gate('test_breaker_a') as g")).rows[0].g.reason, 'circuit_open');
      assert.equal((await svc(as, "select public.service_claude_gate('test_breaker_b') as g")).rows[0].g.allowed, true);
      // Output that failed our own checks is not a provider failure.
      await role(admin, 'test_breaker_c');
      for (let i = 0; i < 4; i += 1) await record(as, 'test_breaker_c', 'invalid_output');
      assert.equal((await svc(as, "select public.service_claude_gate('test_breaker_c') as g")).rows[0].g.allowed, true);
      // After the cool-down a probe is allowed (the failures are old).
      await admin.query(`update public.ai_call_log set created_at = created_at - interval '1 hour' where role = 'test_breaker_a'`);
      assert.equal((await svc(as, "select public.service_claude_gate('test_breaker_a') as g")).rows[0].g.allowed, true);
    },
  },
  {
    name: 'only admin_super can change models, prices and caps; others can read; changes are audited',
    async run({ admin, as }) {
      const sup = await createAdmin(admin, 'admin_super');
      const ops = await createAdmin(admin, 'admin_operations');
      const cfg = (await call(as, ops, 'select public.admin_get_agent_config() as c')).rows[0].c;
      assert.ok(cfg.models.length >= 8 && cfg.prices.length >= 1);
      await assert.rejects(() => call(as, ops, "select public.admin_set_agent_model('moderator','claude-haiku-5-5',null,2000,200,0,true)"), /permission_denied/);
      await assert.rejects(() => call(as, ops, "select public.admin_set_agent_caps('{\"per_user_month_kobo\":1,\"per_mission_kobo\":1,\"platform_day_kobo\":1}'::jsonb, '{\"usd_ngn\":1500}'::jsonb)"), /permission_denied/);
      await call(as, sup, "select public.admin_set_agent_model('moderator','claude-sonnet-5-5',null,2000,200,0,true)"); // the same model as migration 79 sets, so later scenarios still see it
      await assert.rejects(() => call(as, sup, "select public.admin_set_agent_model('moderator','gpt-4',null,2000,200,0,true)"), /violates check|model/i);
      await call(as, sup, "select public.admin_set_agent_price('claude-haiku-5-5', 1, 5, 0.1, true)");
      const a = await admin.query(`select count(*)::int as n from public.audit_log where action in ('agent_model_changed','agent_price_changed')`);
      assert.ok(a.rows[0].n >= 2, 'changes are in the audit log');
      const sum = (await call(as, ops, 'select public.admin_ai_cost_summary(7) as s')).rows[0].s;
      assert.ok(Array.isArray(sum));
    },
  },
];
