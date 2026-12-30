import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearTestCatalog, newBuyer } from '../p13x-fixtures.mjs';
import { answerCapture, waPhone } from '../wa-client.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000316_unregistered_whatsapp_retention${ext}`, import.meta.url), 'utf8');

export const title = 'A number that never makes an account is deleted after 90 days, and its STOP is still respected';

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  // Numbers that other scenarios left behind would be counted here.
  for (let i = 0; i < 20; i += 1) {
    const { rows } = await db.query("select (public.whatsapp_purge_unregistered(now() + interval '400 days') ->> 'deleted')::integer as n");
    if (!rows[0].n) break;
  }
  await db.query('delete from public.whatsapp_purge_daily');
  return {};
}

const one = async (ctx, q, values) => (await ctx.admin.query(q, values)).rows[0];
const count = async (ctx, q, values) => Number((await one(ctx, q, values)).n);
const purge = async (ctx, days = 0) => (await ctx.as({ role: 'service_role' }, (c) =>
  c.query('select public.whatsapp_purge_unregistered(now() + make_interval(days => $1)) r', [days]))).rows[0].r;

/** Every row that still belongs to the identity, by table. */
const left = async (ctx, identity, requestId, threadId) => {
  const out = {};
  for (const [table, column, value] of [
    ['whatsapp_identities', 'id', identity.id], ['whatsapp_buyers', 'whatsapp_identity_id', identity.id],
    ['whatsapp_identity_consents', 'identity_id', identity.id], ['whatsapp_outbox', 'identity_id', identity.id],
    ['whatsapp_inbound_rate', 'identity_id', identity.id], ['whatsapp_claim_tokens', 'whatsapp_identity_id', identity.id],
    ['threads', 'whatsapp_identity_id', identity.id], ['messages', 'thread_id', threadId],
    ['conversation_state', 'thread_id', threadId], ['requests', 'id', requestId],
  ]) {
    const n = await count(ctx, `select count(*) n from public.${table} where ${column} = $1`, [value]);
    if (n) out[table] = n;
  }
  return out;
};

async function writer(ctx) {
  const phone = await waPhone(ctx.admin);
  await answerCapture(phone, await phone.say('I need AC repair in Lekki'));
  const identity = await phone.identity();
  const request = await one(ctx, 'select id from public.requests where whatsapp_identity_id = $1', [identity.id]);
  const thread = await one(ctx, 'select id from public.threads where whatsapp_identity_id = $1', [identity.id]);
  return { phone, identity, request, thread };
}

export const tests = [
  {
    name: 'end to end: nothing before 90 days; after, everything goes, the opt-out stays and is applied again until START',
    async run(ctx) {
      const w = await writer(ctx);
      await w.phone.say('STOP');
      assert.equal((await purge(ctx, 89)).deleted, 0);
      assert.equal((await purge(ctx, 91)).deleted, 1);
      assert.deepEqual(await left(ctx, w.identity, w.request.id, w.thread.id), {});
      assert.deepEqual((await ctx.admin.query('select identities, failed from public.whatsapp_purge_daily')).rows, [{ identities: 1, failed: 0 }]);
      assert.equal(await count(ctx, 'select count(*) n from public.whatsapp_optouts where phone_hash = $1', [w.identity.phone_hash]), 1);
      const columns = (await ctx.admin.query("select column_name from information_schema.columns where table_name = 'whatsapp_optouts' order by 1")).rows.map((r) => r.column_name);
      assert.deepEqual(columns, ['opted_out_at', 'phone_hash']);

      await w.phone.say('hi');
      assert.ok((await w.phone.identity()).opted_out_at, 'still opted out when it comes back');
      await w.phone.say('START');
      assert.equal((await w.phone.identity()).opted_out_at, null);
      assert.equal(await count(ctx, 'select count(*) n from public.whatsapp_optouts where phone_hash = $1', [w.identity.phone_hash]), 0);
      await w.phone.close();
    },
  },
  {
    name: 'a linked account, a number with an open claim, or one with a request still running, is never deleted',
    async run(ctx) {
      const linked = await writer(ctx);
      const user = await newBuyer(ctx.admin);
      await ctx.admin.query("insert into public.verified_phones (phone_e164, user_id, method) values ($1, $2, 'whatsapp_signup')", [linked.phone.phoneE164, user]);
      await ctx.as({ role: 'service_role' }, (c) => c.query('select public.link_whatsapp_identity_to_user($1, $2)', [linked.identity.id, user]));
      const running = await writer(ctx);
      await ctx.admin.query("update public.requests set status = 'active' where id = $1", [running.request.id]);
      const claimed = await writer(ctx);
      await ctx.admin.query("insert into public.claims (request_id, buyer_user_id, summary) values ($1, $2, 'the work was not done')", [claimed.request.id, user]);
      const result = await purge(ctx, 200);
      assert.equal(result.failed, 0);
      for (const w of [linked, running, claimed]) {
        assert.ok((await left(ctx, w.identity, w.request.id, w.thread.id)).whatsapp_identities);
        await w.phone.close();
      }
    },
  },
  {
    name: 'the short message copy goes on the same schedule, and a given-up job loses its payload after 30 days',
    async run(ctx) {
      const w = await writer(ctx);
      await ctx.admin.query("update public.messages set body_summary = 'x', created_at = now() - interval '91 days' where thread_id = $1", [w.thread.id]);
      await ctx.admin.query(`insert into public.job_dead_letters (payload, error_code, created_at) values
        ('{"text":"a"}', 'e', now() - interval '31 days'), ('{"text":"b"}', 'e', now() - interval '1 day')`);
      const result = await purge(ctx);
      assert.ok(result.summaries > 0);
      assert.equal(result.dead_letters, 1);
      assert.equal(await count(ctx, 'select count(*) n from public.messages where thread_id = $1 and body_summary is not null', [w.thread.id]), 0);
      await assert.rejects(ctx.as({ role: 'authenticated' }, (c) => c.query('select public.whatsapp_purge_unregistered()')), /permission denied/);
      await w.phone.close();
    },
  },
  {
    name: 'migration 316 rolls back and applies again',
    async run(ctx) {
      const has = async () => count(ctx, "select count(*) n from pg_proc where proname = 'whatsapp_purge_unregistered'");
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal(await has(), 0);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal(await has(), 1);
    },
  },
];
