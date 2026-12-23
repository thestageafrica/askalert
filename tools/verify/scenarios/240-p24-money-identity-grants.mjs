import assert from 'node:assert/strict';
import { asUser, attempt, newUser, svc, sweep } from '../p24x-fixtures.mjs';

export const title = 'Lockdown: money and identity functions';

const credit = `select public.credit_ledger_apply($1::uuid, 'buyer'::text, 'grant'::text, 5000, 'p240'::text, $2::text, $1::uuid, '{}'::jsonb)`;

export const tests = [
  ...sweep('money', 'money and identity'),
  {
    name: 'a signed-in user cannot add credits to anyone, and anon cannot claim a WhatsApp identity',
    async run({ admin, as }) {
      const [victim, attacker] = [await newUser(admin), await newUser(admin)];
      const balance = async () => (await admin.query("select coalesce(sum(balance_minor), 0)::int as b from public.credit_wallets where user_id in ($1, $2)", [victim, attacker])).rows[0].b;
      for (const [who, target] of [[attacker, victim], [attacker, attacker]]) {
        const error = await attempt(as, { role: 'authenticated', sub: who }, credit, [target, `p240-${who}-${target}`]);
        assert.match(String(error?.message), /permission denied for function credit_ledger_apply/);
      }
      assert.equal(await balance(), 0);
      const claim = await attempt(as, { role: 'anon' }, 'select public.claim_whatsapp_identity_for_user($1::uuid, null::text)', [victim]);
      assert.match(String(claim?.message), /permission denied for function claim_whatsapp_identity_for_user/);
    },
  },
  {
    name: 'a signed-in user charges their own entitlement and never another person’s',
    async run({ admin, as }) {
      const [me, other] = [await newUser(admin), await newUser(admin)];
      const sql = `select public.consume_entitlement($1::uuid, 'buyer', 'create_request', '{}'::jsonb, $2) as r`;
      assert.ok((await asUser(as, me, sql, [me, `p240-own-${me}`])).rows[0].r);
      await assert.rejects(asUser(as, me, sql, [other, `p240-other-${other}`]), /forbidden|permission denied/);
      await assert.rejects(as({ role: 'anon' }, (c) => c.query(sql, [other, `p240-anon-${other}`])), /permission denied/);
      assert.ok((await svc(as, sql, [other, `p240-svc-${other}`])).rows[0].r);
    },
  },
];
