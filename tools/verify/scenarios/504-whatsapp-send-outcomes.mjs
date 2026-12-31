import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { drainClient, loadDrain } from './158-buyer-delivery-drain.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';
export const title = 'WhatsApp sends: the real sender and store, the pilot settings, plain text inside 24 hours, STOP, and a truthful delivery record';

const repo = join(import.meta.dirname, '..', '..', '..');
const load = (file) => import(pathToFileURL(join(repo, 'supabase/functions/process-jobs', file)).href);
const sql = (kind, end) => readFileSync(join(repo, `supabase/${kind}/20261211000433_whatsapp_delivery_outcome${end}`), 'utf8');

/** The part of supabase-js the real outbox store uses here. */
const client = ({ admin, as }) => ({
  async rpc(fn, args = {}) {
    const keys = Object.keys(args);
    const list = fn === 'claim_whatsapp_outbox';
    const res = await as({ role: 'service_role' }, (c) => c.query(`select ${list ? '* from ' : ''}public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})${list ? '' : ' as r'}`,
      keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]))));
    return { data: list ? res.rows : res.rows[0].r, error: null };
  },
  from(table) {
    let set = null;
    const where = [];
    const q = {
      select: () => q,
      update: (values) => { set = values; return q; },
      eq: (column, value) => { where.push([column, value]); return q; },
      async in(column, values) {
        const res = await admin.query(`select * from public.${table} where ${column}::text = any ($1)`, [values]);
        return { data: res.rows, error: null };
      },
      /** Only the form the store uses: `name.eq.x,replaces.eq.x`, with the conditions set before it. */
      async or(text) {
        const any = text.split(',').map((part) => part.split('.eq.'));
        const list = (pairs, from, word) => pairs.map(([k], i) => `${k}::text = $${from + i + 1}`).join(word);
        const both = where.length ? ` and ${list(where, any.length, ' and ')}` : '';
        const res = await admin.query(`select * from public.${table} where (${list(any, 0, ' or ')})${both}`, [...any, ...where].map(([, v]) => v));
        return { data: res.rows, error: null };
      },
      async maybeSingle() {
        const values = [];
        const bind = (v) => `$${values.push(v)}`;
        const assign = set && Object.entries(set).map(([k, v]) => `${k} = ${bind(v)}`).join(', ');
        const cond = where.map(([k, v]) => `${k}::text = ${bind(v)}`).join(' and ');
        const res = await admin.query(set ? `update public.${table} set ${assign} where ${cond} returning *` : `select * from public.${table} where ${cond}`, values);
        return { data: res.rows[0] ?? null, error: null };
      },
      then: (done, fail) => q.maybeSingle().then(done, fail),
    };
    return q;
  },
});

async function send(ctx, config = {}) {
  const { processWhatsAppOutboxBatch } = await load('whatsapp-outbound-bundle.js');
  const { createSupabaseOutboxStore } = await load('outbox-store.ts');
  const sent = [];
  const logs = [];
  const store = createSupabaseOutboxStore(client(ctx), (f) => logs.push(f));
  await processWhatsAppOutboxBatch(store, {
    liveEnabled: true, replyMode: 'live', allowlist: [], ...config,
    graph: { accessToken: 'test', graphVersion: 'v21.0', phoneNumberId: 'PNID', fetchImpl: async (_url, init) => {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 });
    } },
  });
  return { sent, logs };
}
async function person(ctx, hoursAgo, { user = null, optedOut = false } = {}) {
  await ctx.admin.query('delete from public.whatsapp_outbox');
  const phone = `+23480${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const id = (await ctx.admin.query(
    `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at, opted_out_at)
     values ($1, $2, $3, now(), timezone('utc', now()) - make_interval(hours => $4), case when $5 then now() end) returning id`, [phone, randomUUID(), user, hoursAgo, optedOut])).rows[0].id;
  return { id, phone };
}
const queue = (ctx, identity, key, payload) => ctx.admin.query(
  "insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, 'queued')", [identity.id, key, JSON.stringify(payload)]);
const outcome = async (ctx) => (await ctx.admin.query('select status, error_code from public.whatsapp_outbox')).rows[0];
const alert = async () => (await load('whatsapp-outbound-bundle.js')).vendorAlertTemplatePayload({ alertId: randomUUID(), kind: 'bank_changed', values: { name: 'Ada', last4: '4821', until: '14 Dec, 10:00 AM' } });

/** A status notice for a buyer, through the real drain. */
async function notice(ctx, hoursAgo) {
  const w = await world(ctx.admin, ctx.as);
  await ctx.admin.query('delete from public.buyer_update_deliveries');
  await ctx.admin.query('delete from public.notifications where user_id = $1', [w.buyer]);
  await ctx.admin.query('delete from public.whatsapp_identities where user_id = $1', [w.buyer]);
  const me = await person(ctx, hoursAgo, { user: w.buyer });
  await ctx.admin.query('update public.profiles set phone_e164 = $2 where id = $1', [w.buyer, me.phone]);
  await ctx.admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":0,"endHour":0}') on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [w.buyer]);
  await ctx.as({ role: 'service_role' }, (c) => c.query("select public.buyer_fanout_milestone($1, 'job_started', '{}'::jsonb, true)", [w.requestId]));
  await ctx.admin.query("delete from public.buyer_update_deliveries where channel in ('push', 'email')");
  const { drainBuyerUpdateDeliveries } = await loadDrain();
  assert.equal((await drainBuyerUpdateDeliveries(drainClient(ctx.admin, ctx.as, {}), () => {})).sent, 1);
  const read = async () => (await ctx.admin.query("select channel, status, reason from public.buyer_update_deliveries where request_id = $1 order by channel", [w.requestId])).rows;
  const inApp = async () => (await ctx.admin.query('select count(*)::int as n from public.notifications where user_id = $1', [w.buyer])).rows[0].n;
  return { read, inApp };
}

export const tests = [
  {
    name: 'an approved template outside 24 hours obeys the pilot settings',
    async run(ctx) {
      await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name = 'askalert_bank_changed'");
      for (const [config, want, count] of [
        [{ replyMode: 'shadow' }, ['shadow', null], 0], [{ liveEnabled: false }, ['shadow', null], 0],
        [{ replyMode: 'allowlist', allowlist: ['2348000000000'] }, ['skipped', 'not_allowlisted'], 0], [{}, ['sent', null], 1],
      ]) {
        await queue(ctx, await person(ctx, 30), `vendor_alert:${randomUUID()}`, await alert());
        assert.equal((await send(ctx, config)).sent.length, count);
        const row = await outcome(ctx);
        assert.deepEqual([row.status, row.error_code], want);
      }
      await ctx.admin.query("update public.whatsapp_templates set status = 'draft' where name = 'askalert_bank_changed'");
    },
  },
  {
    name: 'inside 24 hours the payout alert and the free quote notice go as filled-in text, with no template approved',
    async run(ctx) {
      await queue(ctx, await person(ctx, 1), `vendor_alert:${randomUUID()}`, await alert());
      const [bank] = (await send(ctx)).sent;
      assert.equal(bank.type, 'text');
      assert.match(bank.text.body, /^Hi Ada, .*ending 4821\. .*\n\nhttps:\/\/www\.askalert\.com\/vendor\/account\/payout\/$/s);
      const { buyerQuoteOutboxPayload } = await load('whatsapp-outbound-bundle.js');
      const page = 'https://www.askalert.com/app/request/open/?id=1';
      const nudge = (templateValues) => buyerQuoteOutboxPayload({ requestId: 'r', deliveryId: 'd', mode: 'template', body: '', templateValues, compareUrl: page, freeNudge: true });
      await queue(ctx, await person(ctx, 1), `buyer-quote-nudge:${randomUUID()}`, nudge({ name: 'Ada', count: '3', request_ref: 'WA-1' }));
      const [quote] = (await send(ctx)).sent;
      assert.match(quote.text.body, /^Hi Ada, 3 vendors .*WA-1/);
      assert.ok(quote.text.body.endsWith(page));
      assert.doesNotMatch(quote.text.body, /\{\{/);
      await queue(ctx, await person(ctx, 1), `buyer-quote-nudge:${randomUUID()}`, nudge({ name: 'Ada' }));
      assert.equal((await send(ctx)).sent.length, 0);
      assert.equal((await outcome(ctx)).error_code, 'template_text_unavailable');
    },
  },
  {
    name: 'neither of those is stopped by a used-up allowance; other messages still are',
    async run(ctx) {
      const { createSupabaseOutboxStore } = await load('outbox-store.ts');
      const w = await world(ctx.admin, ctx.as);
      const me = await person(ctx, 1, { user: w.buyer });
      const real = client(ctx);
      const store = createSupabaseOutboxStore({ from: real.from, rpc: async () => ({ data: { outcome: 'block', reason: 'plan_limit_reached' }, error: null }) }, () => {});
      const meter = (key) => store.consumeEntitlement({ identityId: me.id, action: 'send_whatsapp_service', idempotencyKey: `outbox:${key}` });
      assert.deepEqual([(await meter('vendor_alert:1')).blocked, (await meter('buyer-quote-nudge:1')).blocked, (await meter('buyer-quote:1')).blocked], [false, false, true]);
    },
  },
  {
    name: 'the answer to STOP arrives; nothing else reaches someone who opted out',
    async run(ctx) {
      const text = { channel: 'whatsapp', kind: 'text', body: 'You are unsubscribed from AskAlert WhatsApp messages.' };
      await queue(ctx, await person(ctx, 0, { optedOut: true }), `optout:${randomUUID()}`, { ...text, optOutConfirmation: true, serviceWindowOnly: true });
      assert.equal((await send(ctx)).sent.length, 1);
      await queue(ctx, await person(ctx, 0, { optedOut: true }), `capture:${randomUUID()}`, { ...text, optOutConfirmation: true });
      assert.equal((await send(ctx)).sent.length, 0);
      assert.equal((await outcome(ctx)).error_code, 'opted_out');
    },
  },
  {
    name: 'a status update that is dropped is recorded as skipped, and the buyer still has the in-app notice',
    async run(ctx) {
      const before = async () => {
        const t = await notice(ctx, 30);
        await send(ctx);
        return (await t.read()).find((d) => d.channel === 'whatsapp').status;
      };
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal(await before(), 'sent', 'the fault, reproduced');
      await ctx.admin.query(sql('migrations', '.sql'));

      const late = await notice(ctx, 30);
      assert.equal((await send(ctx)).sent.length, 0);
      assert.deepEqual(await late.read(), [{ channel: 'in_app', status: 'sent', reason: null }, { channel: 'whatsapp', status: 'failed', reason: 'no_template' }]);
      assert.equal(await late.inApp(), 1);

      const near = await notice(ctx, 1);
      assert.equal((await send(ctx)).sent.length, 1);
      assert.equal((await near.read())[1].status, 'sent');

      const shadow = await notice(ctx, 1);
      await send(ctx, { replyMode: 'shadow' });
      assert.deepEqual((await shadow.read())[1], { channel: 'whatsapp', status: 'skipped', reason: 'shadow_mode' });
      await ctx.admin.query('delete from public.whatsapp_outbox');
      await ctx.admin.query('delete from public.buyer_update_deliveries');
    },
  },
];
