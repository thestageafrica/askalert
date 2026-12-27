import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newNumber, serviceConnection, waPhone } from '../wa-client.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000311_whatsapp_safe_concurrency${ext}`, import.meta.url), 'utf8');

export const title = 'WhatsApp: two first messages from a new number at once make one identity, one buyer, one thread';

export async function setup() {
  return {};
}

export const tests = [
  {
    name: 'both messages are processed, nothing fails, and there is one of everything',
    async run(ctx) {
      const waId = newNumber();
      // Two job runners, each with its own database connection, as two invocations would have.
      const first = await waPhone(ctx.admin, { waId });
      const second = await waPhone(ctx.admin, { waId });
      const [a, b] = await Promise.all([first.say('hi'), second.say('hello')]);
      await first.close();
      await second.close();
      assert.equal(a.result.ok, true);
      assert.equal(b.result.ok, true);
      const count = async (sql) => Number((await ctx.admin.query(sql, [`+${waId}`])).rows[0].n);
      assert.equal(await count('select count(*) n from public.whatsapp_identities where phone_e164 = $1'), 1);
      assert.equal(await count('select count(*) n from public.whatsapp_buyers b join public.whatsapp_identities i on i.id = b.whatsapp_identity_id where i.phone_e164 = $1'), 1);
      assert.equal(await count('select count(*) n from public.threads t join public.whatsapp_identities i on i.id = t.whatsapp_identity_id where i.phone_e164 = $1'), 1);
      assert.equal(await count("select count(*) n from public.messages m join public.threads t on t.id = m.thread_id join public.whatsapp_identities i on i.id = t.whatsapp_identity_id where i.phone_e164 = $1 and m.direction = 'in'"), 2);
      assert.equal(Number((await ctx.admin.query("select count(*) n from public.whatsapp_outbox where idempotency_key like 'error:%'")).rows[0].n), 0);
      assert.equal(Number((await ctx.admin.query('select count(*) n from public.whatsapp_identity_leases')).rows[0].n), 0, 'every lease was released');
    },
  },
  {
    name: 'a held number makes the second wait, and an abandoned lease runs out',
    async run(ctx) {
      const waId = newNumber();
      const phone = await waPhone(ctx.admin, { waId });
      await phone.say('hi');
      const identity = await phone.identity();
      const other = await serviceConnection(ctx.admin);
      const lock = async (token, seconds) => (await other.query('select public.lock_whatsapp_identity($1, $2, $3) r', [identity.id, token, seconds])).rows[0].r;
      const [one, two] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
      assert.equal(await lock(one, 30), true);
      assert.equal(await lock(two, 30), false);
      // Released from a different connection than the one that took it.
      assert.equal((await ctx.as({ role: 'service_role' }, (c) => c.query('select public.unlock_whatsapp_identity($1, $2) r', [identity.id, one]))).rows[0].r, true);
      assert.equal(await lock(two, 1), true);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      assert.equal(await lock(one, 30), true, 'an expired lease is taken over');
      await other.end();
      await phone.close();
    },
  },
  {
    name: 'only the job runner may call them',
    async run(ctx) {
      await assert.rejects(ctx.as({ role: 'authenticated' }, (c) => c.query("select public.whatsapp_identity_ensure('+2348000000001', 'h', null, now(), 'v')")), /permission denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.lock_whatsapp_identity(gen_random_uuid(), gen_random_uuid())")), /permission denied/);
    },
  },
  {
    name: 'migration 311 rolls back and applies again',
    async run(ctx) {
      const has = async () => (await ctx.admin.query("select to_regclass('public.whatsapp_identity_leases') is not null as yes")).rows[0].yes;
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal(await has(), false);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal(await has(), true);
    },
  },
];
