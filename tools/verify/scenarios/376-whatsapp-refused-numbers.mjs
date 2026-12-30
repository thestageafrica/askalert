import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearTestCatalog } from '../p13x-fixtures.mjs';
import { newNumber, waConfig, waPhone } from '../wa-client.mjs';

/** Migrations 445 and 507 changed functions made before them, so they come off first, newest first, and go back on after. */
const LATER = ['445_whatsapp_user_ids', '507_whatsapp_window'];
const later = (name, dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000${name}${ext}`, import.meta.url), 'utf8');
const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000315_whatsapp_refused_numbers${ext}`, import.meta.url), 'utf8');

export const title = 'A WhatsApp number that cannot be answered leaves a count and nothing else';

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  return {};
}

const TABLES = ['whatsapp_identities', 'whatsapp_buyers', 'threads', 'messages', 'whatsapp_identity_consents', 'conversation_state', 'whatsapp_outbox', 'requests'];
const rows = async (ctx) => {
  const out = {};
  for (const table of TABLES) out[table] = Number((await ctx.admin.query(`select count(*) n from public.${table}`)).rows[0].n);
  return out;
};
const refusals = async (ctx) => (await ctx.admin.query('select reason, count from public.whatsapp_refused_daily order by reason')).rows;

export const tests = [
  {
    name: 'allowlist and off: no rows for a number that is not allowed, only a count by day and reason',
    async run(ctx) {
      const before = await rows(ctx);
      for (const over of [{ replyMode: 'allowlist', allowlist: ['+2348000000000'] }, { replyMode: 'off' }]) {
        const phone = await waPhone(ctx.admin, { config: waConfig(over) });
        const reply = await phone.say('I need AC repair in Lekki');
        assert.equal(reply.replies.length, 0);
        await phone.close();
      }
      assert.deepEqual(await rows(ctx), before);
      assert.deepEqual(await refusals(ctx), [{ reason: 'not_allowlisted', count: 1 }, { reason: 'reply_mode_off', count: 1 }]);
      const columns = (await ctx.admin.query("select column_name from information_schema.columns where table_name = 'whatsapp_refused_daily' order by 1")).rows.map((r) => r.column_name);
      assert.deepEqual(columns, ['count', 'day', 'reason']);
    },
  },
  {
    name: 'an allowed number, and shadow and live modes, behave as before',
    async run(ctx) {
      const waId = newNumber();
      for (const over of [{ replyMode: 'allowlist', allowlist: [`+${waId}`] }, { replyMode: 'shadow' }, { replyMode: 'live' }]) {
        const phone = await waPhone(ctx.admin, { waId: over.replyMode === 'allowlist' ? waId : newNumber(), config: waConfig(over) });
        await phone.say('hi');
        assert.ok(await phone.identity(), over.replyMode);
        await phone.close();
      }
    },
  },
  {
    name: 'STOP from a number already on file is still honoured',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      await phone.say('hi');
      await phone.close();
      const closed = await waPhone(ctx.admin, { waId: phone.waId, config: waConfig({ replyMode: 'off' }) });
      await closed.say('STOP');
      assert.ok((await closed.identity()).opted_out_at);
      await closed.close();
    },
  },
  {
    name: 'the webhook payload of a refused number is cleared as soon as it is handled, by the job runner only',
    async run(ctx) {
      await ctx.admin.query("insert into public.webhook_events (id, source, payload) values ('evt-376', 'whatsapp', '{\"x\":1}')");
      await ctx.as({ role: 'service_role' }, (c) => c.query("select public.whatsapp_clear_webhook_payloads(array['evt-376'])"));
      assert.equal((await ctx.admin.query("select payload from public.webhook_events where id = 'evt-376'")).rows[0].payload, null);
      await assert.rejects(ctx.as({ role: 'authenticated' }, (c) => c.query("select public.whatsapp_clear_webhook_payloads(array['evt-376'])")), /permission denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.whatsapp_record_refused('reply_mode_off')")), /permission denied/);
    },
  },
  {
    name: 'migration 315 rolls back and applies again',
    async run(ctx) {
      const has = async () => (await ctx.admin.query("select to_regclass('public.whatsapp_refused_daily') is not null as yes")).rows[0].yes;
      // Migration 481 has a trigger on a column of 445. It steps aside, and goes back exactly as the database had it.
      const kept = async () => (await ctx.admin.query("select pg_get_triggerdef(oid) as def, tgenabled as state from pg_trigger where tgname = 'plug_remember_user_id' and tgrelid = 'public.whatsapp_identities'::regclass")).rows;
      const trigger = await kept();
      assert.equal(trigger.length, 1);
      await ctx.admin.query('drop trigger plug_remember_user_id on public.whatsapp_identities');
      for (const name of [...LATER].reverse()) await ctx.admin.query(later(name, 'rollbacks', '.down.sql'));
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal(await has(), false);
      await ctx.admin.query(sql('migrations', '.sql'));
      for (const name of LATER) await ctx.admin.query(later(name, 'migrations', '.sql'));
      await ctx.admin.query(trigger[0].def);
      assert.equal(await has(), true);
      assert.deepEqual(await kept(), trigger);
    },
  },
];
