/** Scenario 173: payment_mode_public tells a signed-in user the mode, and nobody else. */
import assert from 'node:assert/strict';
import { call, newBuyer } from '../p13x-fixtures.mjs';

export const title = 'payment_mode_public: sandbox flag for signed-in users only';

export const tests = [
  {
    name: 'a signed-in buyer gets the sandbox flag, and it follows the provider settings',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const original = (await admin.query("select sandbox from public.payment_provider_settings where id = 'default'")).rows[0].sandbox;
      try {
        for (const flag of [true, false]) {
          await admin.query("update public.payment_provider_settings set sandbox = $1 where id = 'default'", [flag]);
          const r = (await call(as, buyer, 'select public.payment_mode_public() as r')).rows[0].r;
          assert.deepEqual(r, { sandbox: flag });
        }
      } finally {
        await admin.query("update public.payment_provider_settings set sandbox = $1 where id = 'default'", [original]);
      }
    },
  },
  {
    name: 'a signed-out caller is refused',
    async run({ as }) {
      await assert.rejects(() => as({ role: 'anon' }, (c) => c.query('select public.payment_mode_public()')), /permission denied/);
    },
  },
];
