/** Shared by scenarios 505 to 512: the real WhatsApp store and sender against the test database, and a fake WhatsApp. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FEE, addQuote, choose, makeWorld } from './p13x-fixtures.mjs';
import { makeChat } from './p23x-fixtures.mjs';

const repo = join(import.meta.dirname, '..', '..');
export const loadJob = (file) => {
  globalThis.Deno ??= { env: { get: (k) => process.env[k] } };
  return import(pathToFileURL(join(repo, 'supabase/functions/process-jobs', file)).href);
};

/** The part of supabase-js the drains and the outbox store use. */
export const client = ({ admin, as }) => ({
  async rpc(fn, args = {}) {
    const keys = Object.keys(args);
    const list = fn === 'claim_whatsapp_outbox';
    try {
      const res = await as({ role: 'service_role' }, (c) => c.query(`select ${list ? '* from ' : ''}public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})${list ? '' : ' as r'}`,
        keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]))));
      return { data: list ? res.rows : res.rows[0].r, error: null };
    } catch (e) {
      return { data: null, error: { message: e.message } };
    }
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
        const values = [...any, ...where].map(([, v]) => v);
        const sql = (list, from, word) => list.map(([k], i) => `${k}::text = $${from + i + 1}`).join(word);
        const res = await admin.query(`select * from public.${table} where (${sql(any, 0, ' or ')})${where.length ? ` and ${sql(where, any.length, ' and ')}` : ''}`, values);
        return { data: res.rows, error: null };
      },
      async upsert(row) {
        const keys = Object.keys(row);
        await admin.query(`insert into public.${table} (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) on conflict do nothing`,
          keys.map((k) => (row[k] !== null && typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k])));
        return { error: null };
      },
      insert: (row) => q.upsert(row),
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

/** Runs the real sender once. Returns what WhatsApp was asked to send. */
export async function send(ctx, config = {}) {
  const { processWhatsAppOutboxBatch } = await loadJob('whatsapp-outbound-bundle.js');
  const { createSupabaseOutboxStore } = await loadJob('outbox-store.ts');
  const sent = [];
  await processWhatsAppOutboxBatch(createSupabaseOutboxStore(client(ctx), () => {}), {
    liveEnabled: true, replyMode: 'live', allowlist: [], batchSize: 50, ...config,
    graph: { accessToken: 'test', graphVersion: 'v21.0', phoneNumberId: 'PNID', fetchImpl: async (_url, init) => {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 });
    } },
  });
  return sent;
}

export async function phone(ctx, userId, hoursAgo = 0) {
  const id = randomUUID();
  await ctx.admin.query(
    `insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now() - make_interval(hours => $5))`,
    [id, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`, `p40-${id}`, userId, hoursAgo]);
  return id;
}

/** Puts a person's quiet hours around the present hour, or away from it. Returns the hour they end. */
export async function quiet(ctx, userId, on) {
  const hour = (new Date().getUTCHours() + 1) % 24;
  const hours = on ? { startHour: hour, endHour: (hour + 3) % 24 } : { startHour: (hour + 5) % 24, endHour: (hour + 6) % 24 };
  await ctx.admin.query('insert into public.notification_preferences (user_id, quiet_hours) values ($1, $2) on conflict (user_id) do update set quiet_hours = excluded.quiet_hours', [userId, JSON.stringify(hours)]);
  return hours.endHour;
}

/** A booking with a buyer and a vendor, each with their own WhatsApp number. */
export async function bookingWorld(ctx) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const { bookingId } = await choose(ctx, w, q);
  return { w, vendor: q.vendor, bookingId, buyerPhone: await phone(ctx, w.buyer), vendorPhone: await phone(ctx, q.vendor.userId) };
}

export async function sendBooking(ctx, x, eventKey) {
  process.env.BOOKING_BUTTON_SECRET = 'verify-secret-not-real';
  const { drainBookingWhatsApp } = await loadJob('booking-deliveries.ts');
  await ctx.admin.query("update public.booking_wa_queue set status = 'done'");
  await ctx.admin.query(`select public.booking_write_event($1, $2, 'system', null, '{}'::jsonb, $3)`, [x.bookingId, eventKey, `p40:${eventKey}:${randomUUID()}`]);
  const logs = [];
  await drainBookingWhatsApp(client(ctx), (f) => logs.push(f), 'https://example.test');
  assert.deepEqual(logs, []);
}

/** A buyer and vendor chat, with both people on WhatsApp. */
export async function relayChat(ctx) {
  const c = await makeChat(ctx, { involvement: 'relay' });
  c.buyerUser = c.buyer.userId ?? c.buyer;
  c.buyerPhone = await phone(ctx, c.buyerUser);
  c.vendorPhone = await phone(ctx, null);
  await ctx.admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now())', [c.vendor.profileId, c.vendorPhone]);
  await ctx.admin.query('delete from public.whatsapp_outbox');
  return c;
}

/** One side writes in WhatsApp, through the real function behind the webhook. */
export async function writes(ctx, c, side, body) {
  await ctx.admin.query('delete from public.usage_events');
  const r = await client(ctx).rpc('whatsapp_relay_inbound', { p_identity_id: c[`${side}Phone`], p_body: body, p_context_wamid: null, p_conversation_id: c.conversationId });
  assert.equal(r.error, null, r.error?.message);
  return r.data;
}

export const outbox = async (ctx, identityId) =>
  (await ctx.admin.query('select idempotency_key as key, status, error_code as error, not_before, payload from public.whatsapp_outbox where identity_id = $1 order by created_at', [identityId])).rows;
