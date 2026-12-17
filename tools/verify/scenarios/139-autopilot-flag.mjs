import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

export const title = 'Autopilot off switch: AGENT_AUTOPILOT_ENABLED refuses start, continue and send; stop always works';

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const setFlag = (admin, on) =>
  admin.query(
    `insert into public.app_settings (key, value) values ('AGENT_AUTOPILOT_ENABLED', $1::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [JSON.stringify({ enabled: on })],
  );

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@flag.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'Flag Buyer', $2) on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

const SETTINGS = JSON.stringify({ ceilingMinor: 60_000_00, targetMinor: 50_000_00 });

export const tests = [
  {
    name: 'the flag exists and is false by default',
    async run({ admin, as }) {
      await admin.query("delete from public.app_settings where key = 'AGENT_AUTOPILOT_ENABLED'");
      await admin.query(
        `insert into public.app_settings (key, value) values ('AGENT_AUTOPILOT_ENABLED', '{"enabled": false}'::jsonb)`,
      );
      assert.equal((await svc(as, 'select public.autopilot_enabled() as e')).rows[0].e, false);
      // A missing row also counts as off.
      await admin.query("delete from public.app_settings where key = 'AGENT_AUTOPILOT_ENABLED'");
      assert.equal((await svc(as, 'select public.autopilot_enabled() as e')).rows[0].e, false);
    },
  },
  {
    name: 'flag off: start, send and shortlist refuse with a safe message and nothing is created',
    async run({ admin, as }) {
      await setFlag(admin, false);
      const buyer = await newBuyer(admin);
      const requestId = randomUUID();

      for (const confirm of [false, true]) {
        const r = (await call(as, buyer, 'select public.buyer_confirm_autopilot($1, $2::jsonb, $3) as r', [requestId, SETTINGS, confirm])).rows[0].r;
        assert.equal(r.ok, false);
        assert.equal(r.code, 'autopilot_disabled');
        assert.match(r.message, /not available/i);
      }
      const runs = await admin.query('select count(*)::int as n from public.autopilot_runs where request_id = $1', [requestId]);
      assert.equal(runs.rows[0].n, 0, 'no run was started');

      const turn = (await svc(as, "select public.agent_hub_autopilot_turn($1, 'Quote 50000 naira') as r", [randomUUID()])).rows[0].r;
      assert.equal(turn.ok, false);
      assert.equal(turn.code, 'autopilot_disabled');
      assert.equal(turn.sent, false);

      const list = (await call(as, buyer, 'select public.autopilot_present_shortlist($1) as r', [requestId])).rows[0].r;
      assert.equal(list.code, 'autopilot_disabled');
    },
  },
];
