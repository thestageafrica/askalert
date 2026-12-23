import assert from 'node:assert/strict';
import { asAnon, asUser, attempt, newUser, svc, sweep } from '../p24x-fixtures.mjs';

export const title = 'Lockdown: nothing that creates a notice, email, push or WhatsApp message is open';

const count = async (admin, user) => (await admin.query('select count(*)::int as n from public.notifications where user_id = $1', [user])).rows[0].n;
const call = `select public.notify($1::text, 'buyer'::text, 'payment.receipt'::text, '{}'::jsonb, null, $2::text, null, null)`;

export const tests = [
  ...sweep('notify', 'notification senders'),
  {
    name: 'a signed-in session cannot create a notice for another user, by function or by insert; the server still can',
    async run({ admin, as }) {
      const [victim, attacker] = [await newUser(admin), await newUser(admin)];
      const error = await attempt(as, { role: 'authenticated', sub: attacker }, call, [victim, `p241-${victim}`]);
      assert.match(String(error?.message), /permission denied for function notify/);
      const insert = `insert into public.notifications (user_id, event_type, title, body, url) values ($1, 'x', 'T', 'B', '/app/')`;
      await assert.rejects(asUser(as, attacker, insert, [victim]), /permission denied|row-level security/);
      await assert.rejects(asAnon(as, insert, [victim]), /permission denied|row-level security/);
      await assert.rejects(asAnon(as, insert, ['demo-buyer']), /permission denied|row-level security/);
      assert.equal(await count(admin, victim), 0);
      await svc(as, call, [victim, `p241-svc-${victim}`]);
      assert.ok((await count(admin, victim)) >= 1);
    },
  },
];
