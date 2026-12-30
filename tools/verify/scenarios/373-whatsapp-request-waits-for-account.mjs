import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin, signedIn } from '../helpers.mjs';
import { clearTestCatalog, newBuyer } from '../p13x-fixtures.mjs';
import { answerCapture, waPhone } from '../wa-client.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000312_requests_wait_for_account${ext}`, import.meta.url), 'utf8');

export const title = 'WhatsApp request from a number with no account: saved and held, sent to nobody until linked';

/** The number steps 1 to 4 follow. */
const shared = {};

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  return {};
}

const one = async (ctx, sql, values) => (await ctx.admin.query(sql, values)).rows[0];
const count = async (ctx, sql, values) => Number((await one(ctx, sql, values)).n);
const requestsOf = async (ctx, phone) => (await ctx.admin.query(
  'select r.* from public.requests r join public.whatsapp_identities i on i.id = r.whatsapp_identity_id where i.phone_e164 = $1 order by r.created_at', [phone.phoneE164])).rows;
const service = (ctx, sql, values) => ctx.as({ role: 'service_role' }, (c) => c.query(sql, values));
const untouched = async (ctx, id) => {
  for (const table of ['missions', 'vendor_leads', 'request_matches']) {
    assert.equal(await count(ctx, `select count(*) n from public.${table} where request_id = $1`, [id]), 0, table);
  }
  assert.equal(await count(ctx, "select count(*) n from public.usage_events where request_id = $1", [id]), 0);
};
const send = async (phone) => answerCapture(phone, await phone.say('I need AC repair in Lekki'));

export const tests = [
  {
    name: '1. submitting saves a waiting request: no mission, timers, match, lead or allowance, and the link is sent',
    async run(ctx) {
      shared.phone = await waPhone(ctx.admin);
      const reply = await send(shared.phone);
      const [request, ...rest] = await requestsOf(ctx, shared.phone);
      assert.equal(rest.length, 0);
      assert.equal(request.status, 'waiting_for_account');
      assert.equal(request.lifecycle, 'DRAFT');
      assert.equal(request.buyer_user_id, null);
      assert.ok(request.waiting_expires_at - Date.now() > 6.9 * 86400_000);
      await untouched(ctx, request.id);
      assert.equal((await shared.phone.identity()).free_requests_used, 0);
      assert.match(reply.text, new RegExp(`${request.request_ref}.*will go to vendors once your account is linked`));
      assert.match(reply.text, /auth\/claim\/\?token=/);
      assert.match((await shared.phone.say('status')).text, /waiting for your account/i);
    },
  },
  {
    name: '2. Edit then Submit changes the same request and keeps its code',
    async run(ctx) {
      const [before] = await requestsOf(ctx, shared.phone);
      const edited = await shared.phone.say('edit');
      const reply = await answerCapture(shared.phone, edited, { service: 'fumigation' });
      const after = await requestsOf(ctx, shared.phone);
      assert.equal(after.length, 1, reply.text);
      assert.equal(after[0].id, before.id);
      assert.equal(after[0].request_ref, before.request_ref);
      const items = (await ctx.admin.query('select service_slug from public.request_items where request_id = $1', [before.id])).rows.map((r) => r.service_slug);
      assert.deepEqual(items, ['fumigation']);
    },
  },
  {
    name: '3. staff see it, cannot add a vendor to it, and are alerted after 24 hours',
    async run(ctx) {
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const [request] = await requestsOf(ctx, shared.phone);
      const listed = (await ctx.as(signedIn(boss.userId), (c) => c.query("select status from public.admin_list_requests(p_status => 'waiting_for_account')"))).rows;
      assert.equal(listed.length, 1);
      const thread = await one(ctx, 'select id from public.threads where whatsapp_identity_id = $1', [request.whatsapp_identity_id]);
      const marked = (await ctx.as(signedIn(boss.userId), (c) => c.query('select public.admin_waiting_threads($1::uuid[]) r', [[thread.id]]))).rows[0].r;
      assert.deepEqual(marked, [thread.id]);
      const vendor = await one(ctx, 'select id from public.vendor_profiles limit 1');
      await assert.rejects(ctx.as(signedIn(boss.userId), (c) => c.query('select public.admin_add_request_vendor($1, $2, $3)', [request.id, vendor?.id ?? request.id, 'owner asked for this vendor'])), /no_mission/);
      await ctx.admin.query("update public.requests set created_at = now() - interval '25 hours' where id = $1", [request.id]);
      await service(ctx, 'select public.request_run_timers(50)');
      await service(ctx, 'select public.request_run_timers(50)');
      assert.equal(await count(ctx, "select count(*) n from public.admin_notifications where dedupe_key = $1", [`request-waiting:${request.id}`]), 1);
    },
  },
  {
    name: '4. older than 48 hours when linked: one question first, then "yes" sends it',
    async run(ctx) {
      const [request] = await requestsOf(ctx, shared.phone);
      await ctx.admin.query("update public.requests set created_at = now() - interval '50 hours' where id = $1", [request.id]);
      const buyer = await newBuyer(ctx.admin);
      // Stands in for linking: whatever links a number gives its requests a buyer.
      await ctx.admin.query('update public.whatsapp_identities set user_id = $1 where id = $2', [buyer, request.whatsapp_identity_id]);
      await ctx.admin.query('update public.requests set buyer_user_id = $1 where id = $2', [buyer, request.id]);
      await service(ctx, 'select public.request_run_timers(50)');
      const [held] = await requestsOf(ctx, shared.phone);
      assert.equal(held.status, 'waiting_for_account');
      await untouched(ctx, request.id);
      assert.equal(await count(ctx, 'select count(*) n from public.whatsapp_outbox where idempotency_key = $1', [`waiting-confirm:${request.id}`]), 1);
      const reply = await shared.phone.say('yes');
      assert.match(reply.text, /now going to vendors/);
      const [live] = await requestsOf(ctx, shared.phone);
      assert.equal(live.status, 'active');
      assert.equal(live.request_ref, request.request_ref);
      assert.equal(await count(ctx, 'select count(*) n from public.missions where request_id = $1', [request.id]), 1);
      await shared.phone.close();
    },
  },
  {
    name: '5. never linked: expires after 7 days with one message, then nothing',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      await send(phone);
      const [request] = await requestsOf(ctx, phone);
      await ctx.admin.query("update public.requests set waiting_expires_at = now() - interval '1 minute' where id = $1", [request.id]);
      await service(ctx, 'select public.request_run_timers(50)');
      await service(ctx, 'select public.request_run_timers(50)');
      const [expired] = await requestsOf(ctx, phone);
      assert.equal(expired.status, 'expired');
      assert.equal(expired.lifecycle, 'EXPIRED');
      await untouched(ctx, request.id);
      assert.equal(await count(ctx, "select count(*) n from public.whatsapp_outbox where idempotency_key like 'waiting-%' and identity_id = $1", [request.whatsapp_identity_id]), 1);
      assert.doesNotMatch((await phone.say('status')).text, new RegExp(expired.request_ref));
      await phone.close();
    },
  },
  {
    name: '6. a mission that expires takes its request with it (it no longer shows as open)',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      await send(phone);
      const [request] = await requestsOf(ctx, phone);
      const buyer = await newBuyer(ctx.admin);
      await ctx.admin.query('update public.requests set buyer_user_id = $1 where id = $2', [buyer, request.id]);
      assert.equal((await requestsOf(ctx, phone))[0].status, 'active');
      await ctx.admin.query("update public.missions set expires_at = now() - interval '1 minute' where request_id = $1", [request.id]);
      await service(ctx, 'select public.request_run_timers(50)');
      const [after] = await requestsOf(ctx, phone);
      assert.equal(after.status, 'expired');
      assert.equal(after.lifecycle, 'EXPIRED');
      assert.doesNotMatch((await phone.say('status')).text, new RegExp(after.request_ref));
      await phone.close();
    },
  },
  {
    name: '7. a missing detail: the request waits, and the typed answer is read as the answer',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      const confirm = await answerCapture(phone, await phone.say('I need AC repair in Lekki'), { stopAtConfirm: true });
      assert.match(confirm.text, /confirm your ask/i);
      // The draft loses its service, as a half-read message can leave it.
      await ctx.admin.query(`update public.conversation_state set state = jsonb_set(state, '{draft,items}', '[]'::jsonb) where thread_id in
        (select t.id from public.threads t join public.whatsapp_identities i on i.id = t.whatsapp_identity_id where i.phone_e164 = $1)`, [phone.phoneE164]);
      const asked = await phone.tap((await phone.choices()).find((c) => /confirm:submit/.test(c.id)).id);
      assert.match(asked.text, /one more detail/i);
      const [stub] = await requestsOf(ctx, phone);
      assert.equal(stub.status, 'waiting_for_account');
      const answered = await phone.say('AC repair');
      assert.doesNotMatch(answered.text, /unfinished request/i);
      await answerCapture(phone, answered);
      const after = await requestsOf(ctx, phone);
      assert.equal(after.length, 1);
      assert.equal(after[0].request_ref, stub.request_ref);
      assert.equal(await count(ctx, "select count(*) n from public.request_items where request_id = $1 and service_slug = 'ac-repair'", [stub.id]), 1);
      await phone.close();
    },
  },
  {
    name: 'Autopilot needs an account: asked for without one it is saved as Match, and staff takeover is refused plainly',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      await send(phone);
      const [held] = await requestsOf(ctx, phone);
      const items = (await ctx.admin.query('select service_slug "serviceSlug", quantity, attributes from public.request_items where request_id = $1', [held.id])).rows
        .map((item) => ({ ...item, quantity: Number(item.quantity) }));
      const need = { ...held.need_payload, categorySlug: held.category_slug, locationSlug: held.area_slug, items, involvement: 'autopilot' };
      const made = (await service(ctx, "select public.request_create('whatsapp', null, $1, $2, $3::jsonb, null) r",
        [held.whatsapp_buyer_id, held.whatsapp_identity_id, JSON.stringify({ ...need, waitingRequestId: held.id })])).rows[0].r;
      const after = (await requestsOf(ctx, phone)).find((r) => r.id === made.request_id);
      assert.equal(after.need_payload.involvement, 'match');
      assert.equal(await count(ctx, 'select count(*) n from public.autopilot_runs where request_id = $1', [after.id]), 0);
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const taken = (await ctx.as(signedIn(boss.userId), (c) => c.query('select public.admin_autopilot_takeover($1) r', [after.id]))).rows[0].r;
      assert.equal(taken.ok, false);
      assert.equal(taken.error, 'account_required');
      await phone.close();
    },
  },
  {
    name: 'migration 312 rolls back (a waiting request is closed off, not sent) and applies again',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      await send(phone);
      const [request] = await requestsOf(ctx, phone);
      assert.equal(request.status, 'waiting_for_account');
      await phone.close();
      const hasColumn = () => count(ctx, "select count(*) n from information_schema.columns where table_schema = 'public' and table_name = 'requests' and column_name = 'waiting_expires_at'");
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal(await hasColumn(), 0);
      assert.equal((await requestsOf(ctx, phone))[0].status, 'cancelled');
      await untouched(ctx, request.id);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal(await hasColumn(), 1);
    },
  },
];
