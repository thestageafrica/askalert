/** Scenario 608: the pull-up's own message with a one-time code, and the seconds to cancel a WhatsApp message to another person (migration 521). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { call } from '../p13x-fixtures.mjs';
import { client, loadJob, quiet, relayChat, send, sendBooking, bookingWorld } from '../p40-fixtures.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { waPhone } from '../wa-client.mjs';

export const title = 'The pull-up code opens the window and reaches nobody; a WhatsApp message to another person can be cancelled for some seconds';

const EXPIRED = 'That link has expired. Open AskAlert and tap again.';
const user = (id) => ({ userId: id });
const setting = (ctx, n) => ctx.admin.query("update public.price_settings set value_minor = $1 where key = 'relay_undo_seconds'", [n]);
const codeFor = async (ctx, id, side) => (await rpc(ctx, user(id), 'select public.whatsapp_window_code($1) as r', [side])).code;
const pullUp = (code) => `Keep my AskAlert alerts on · ${code}`;
const counts = async (ctx) => row(ctx, `select (select count(*)::int from public.messages where conversation_id is not null) as chat, (select count(*)::int from public.usage_events) as used,
  (select count(*)::int from public.whatsapp_outbox where idempotency_key like 'relay:%') as relays, (select count(*)::int from public.notifications) as notices`);

/** A buyer and an approved vendor in one chat, both with a verified number, both answering a moment ago. */
async function world(ctx) {
  await ctx.admin.query("update public.feature_switches set enabled = true where key = 'window_prompt_enabled'");
  await ctx.as({ role: 'service_role' }, (c) => c.query("select public.record_whatsapp_reach('live', '{}')"));
  await setting(ctx, 10);
  const c = await relayChat(ctx);
  await ctx.admin.query("update public.vendor_profiles set status = 'approved' where id = $1", [c.vendor.profileId]);
  await ctx.admin.query('update public.whatsapp_identities set user_id = $2 where id = $1', [c.vendorPhone, c.vendor.userId]);
  for (const [id, who] of [[c.buyerPhone, c.buyerUser], [c.vendorPhone, c.vendor.userId]]) {
    await ctx.admin.query('insert into public.verified_phones (user_id, phone_e164) select $2, phone_e164 from public.whatsapp_identities where id = $1', [id, who]);
    await quiet(ctx, who, false);
  }
  const phone = async (side) => waPhone(ctx.admin, { waId: (await row(ctx, 'select phone_e164 as p from public.whatsapp_identities where id = $1', [c[`${side}Phone`]])).p.slice(1) });
  c.buyerWa = await phone('buyer');
  c.vendorWa = await phone('vendor');
  c.close = async () => { await c.buyerWa.close(); await c.vendorWa.close(); };
  return c;
}
/** What the writer reads, without the message that waits for the other person. */
const answer = (said) => said.replies.filter((r) => !/^(Question|Reply) from /.test(r.payload.body ?? ''));
const line = (said) => answer(said).map((r) => r.payload.body).join('\n');
const relay = (ctx) => row(ctx, "select id, idempotency_key as key, status, error_code as error, extract(epoch from not_before - now()) as wait, payload from public.whatsapp_outbox where idempotency_key ~ '^relay:[0-9a-f-]{36}$' order by created_at desc limit 1");
const due = (ctx) => ctx.admin.query("update public.whatsapp_outbox set not_before = now() - interval '1 second' where status = 'queued' and not_before is not null");
const texts = (sent) => sent.map((m) => m.text?.body ?? m.interactive?.body?.text ?? '');

export const tests = [
  {
    name: 'With a chat open, the pull-up of either side gets "all set", opens the window, and the other side receives nothing',
    async run(ctx) {
      const c = await world(ctx);
      try {
        // The chat is live: a plain word goes to the other side.
        assert.match(line(await c.vendorWa.say('On my way')), /^Sending to /);
        assert.match(line(await c.buyerWa.say('Thank you')), /^Sending to /);
        for (const [side, wa, id, identity] of [['vendor', c.vendorWa, c.vendor.userId, c.vendorPhone], ['buyer', c.buyerWa, c.buyerUser, c.buyerPhone]]) {
          await ctx.admin.query("update public.whatsapp_identities set last_inbound_at = now() - interval '30 hours' where id = $1", [identity]);
          const code = await codeFor(ctx, id, side);
          assert.match(code, /^[2-9A-HJKMNP-Z]{5}$/);
          assert.equal(await codeFor(ctx, id, side), code, 'the same code while it lasts');
          const before = await counts(ctx);
          const said = await wa.say(pullUp(code));
          assert.match(said.text, /^You're all set ✓ AskAlert can message you here for the next 24 hours\./);
          assert.equal(said.replies.length, 1);
          assert.equal(said.replies[0].payload.serviceWindowOnly, true);
          assert.deepEqual(await counts(ctx), before, 'no chat message, no notice, no allowance');
          assert.equal((await rpc(ctx, user(id), 'select public.my_whatsapp_window($1) as r', [side])).state, 'open');
          assert.equal((await row(ctx, "select count(*)::int as n from public.whatsapp_window_taps where user_id = $1 and action = 'confirmed'", [id])).n, 1);
          assert.equal((await row(ctx, 'select count(*)::int as n from public.messages where body ilike $1', [`%${code}%`])).n, 0, 'the code is not kept');
          assert.equal((await wa.say(pullUp(code))).text, EXPIRED, 'once');
          assert.deepEqual(await counts(ctx), before);
          assert.notEqual(await codeFor(ctx, id, side), code);
        }
      } finally { await c.close(); }
    },
  },
  {
    name: 'The answer has one line about the open request, and its first line is a setting',
    async run(ctx) {
      const c = await world(ctx);
      try {
        assert.match((await c.buyerWa.say(pullUp(await codeFor(ctx, c.buyerUser, 'buyer')))).text, /\nYour open request: .+\.$/);
        await ctx.admin.query(`update public.app_settings set value = value || '{"window_set_body": "Done. We will write here."}'::jsonb where key = 'whatsapp.first_contact_texts'`);
        await ctx.admin.query("update public.requests set lifecycle = 'CANCELLED', status = 'cancelled' where buyer_user_id = $1", [c.buyerUser]);
        assert.equal((await c.buyerWa.say(pullUp(await codeFor(ctx, c.buyerUser, 'buyer')))).text, 'Done. We will write here.');
      } finally {
        await ctx.admin.query("update public.app_settings set value = value - 'window_set_body' where key = 'whatsapp.first_contact_texts'");
        await c.close();
      }
    },
  },
  {
    name: 'Old, wrong, missing, other person’s and wrong-side codes: one neutral answer, nothing relayed; case, spaces and autocorrect do not matter',
    async run(ctx) {
      const c = await world(ctx);
      try {
        await c.vendorWa.say('Hello');
        const code = await codeFor(ctx, c.vendor.userId, 'vendor');
        const before = await counts(ctx);
        // From the buyer's number, and still good for its owner afterwards.
        assert.equal((await c.buyerWa.say(pullUp(code))).text, EXPIRED);
        for (const text of [pullUp('22222'), 'Keep my AskAlert alerts on', pullUp('K7')]) assert.equal((await c.vendorWa.say(text)).text, EXPIRED, text);
        // A vendor's code when the account is not an approved vendor.
        const buyersVendorCode = await codeFor(ctx, c.buyerUser, 'vendor');
        assert.equal((await c.buyerWa.say(pullUp(buyersVendorCode))).text, EXPIRED);
        await ctx.admin.query("update public.whatsapp_window_codes set expires_at = now() - interval '1 second' where user_id = $1", [c.vendor.userId]);
        assert.equal((await c.vendorWa.say(pullUp(code))).text, EXPIRED);
        assert.deepEqual(await counts(ctx), before);
        const fresh = await codeFor(ctx, c.vendor.userId, 'vendor');
        assert.match((await c.vendorWa.say(`KEEP my ask alert Alert's  on - ${fresh.slice(0, 2).toLowerCase()} ${fresh.slice(2)}.`)).text, /^You're all set/);
        // A sentence of a person is a message like any other. A bare Hi is in scenario 593.
        assert.match(line(await c.vendorWa.say('Keep my AskAlert alerts on, I will call the customer tomorrow')), /^Sending to /);
      } finally { await c.close(); }
    },
  },
  {
    name: 'A number that is not on the pilot list gets no answer, and its code stays unused',
    async run(ctx) {
      const c = await world(ctx);
      const code = await codeFor(ctx, c.buyerUser, 'buyer');
      const other = await waPhone(ctx.admin, { waId: c.buyerWa.waId, config: { replyMode: 'allowlist', allowlist: ['+2340000000000'] } });
      const listed = await waPhone(ctx.admin, { waId: c.buyerWa.waId, config: { replyMode: 'allowlist', allowlist: [`+${c.buyerWa.waId}`] } });
      try {
        assert.equal((await other.say(pullUp(code))).text, '');
        assert.equal((await row(ctx, 'select used_at from public.whatsapp_window_codes where user_id = $1', [c.buyerUser])).used_at, null);
        assert.match((await listed.say(pullUp(code))).text, /^You're all set/);
      } finally { await other.close(); await listed.close(); await c.close(); }
    },
  },
  {
    name: 'Cancel in time: nothing leaves, and the message, the notice and the push are gone',
    async run(ctx) {
      const c = await world(ctx);
      try {
        await ctx.admin.query('delete from public.whatsapp_outbox');
        const said = await c.vendorWa.say('Meant for someone else');
        const [confirm] = said.replies.filter((r) => r.payload.undoFor);
        assert.match(confirm.payload.body, /^Sending to .+ in 10 s\.$/);
        assert.equal(confirm.payload.buttons[0].title, 'Not for them? Cancel');
        const id = confirm.payload.undoFor;
        // In the app it shows at once.
        assert.equal((await row(ctx, 'select conversation_id as c from public.messages where id = $1', [id])).c, c.conversationId);
        assert.equal((await row(ctx, "select count(*)::int as n from public.notifications where data->>'message_id' = $1", [id])).n, 1);
        const push = () => row(ctx, "select d.status, d.reason, d.not_before > now() as waits from public.push_event_deliveries d where d.user_id = $1 order by created_at desc limit 1", [c.buyerUser]);
        assert.equal((await push()).waits, true);
        // The first run sends the confirmation only, and the ten seconds start then.
        assert.deepEqual(texts(await send(ctx)), [confirm.payload.body]);
        const held = await relay(ctx);
        assert.equal(held.status, 'queued');
        assert.ok(held.wait > 8 && held.wait <= 10, String(held.wait));
        assert.equal((await send(ctx)).length, 0);
        assert.equal((await c.vendorWa.tap(confirm.payload.buttons[0].id)).text, 'Cancelled, nothing was sent.');
        await due(ctx);
        assert.deepEqual(texts(await send(ctx)), ['Cancelled, nothing was sent.']);
        assert.equal((await relay(ctx)).error, 'sender_cancelled');
        assert.equal((await row(ctx, "select count(*)::int as n from public.notifications where data->>'message_id' = $1", [id])).n, 0);
        assert.deepEqual(await push(), { status: 'skipped', reason: 'sender_cancelled', waits: true });
        assert.equal((await row(ctx, 'select conversation_id as c from public.messages where id = $1', [id])).c, null);
      } finally { await c.close(); }
    },
  },
  {
    name: 'After the seconds it is delivered, its sender reads "Sent", and a late Cancel says so; the worker waits for it by itself',
    async run(ctx) {
      const c = await world(ctx);
      try {
        await setting(ctx, 1);
        const said = await c.vendorWa.say('See you at ten');
        const [confirm] = said.replies.filter((r) => r.payload.undoFor);
        assert.ok(confirm, said.text);
        assert.match(confirm.payload.body, / in 1 s\.$/);
        await send(ctx);
        const { sendHeldRelays } = await loadJob('undo-drain.ts');
        const sent = [];
        const rounds = await sendHeldRelays({
          nextDue: async () => (await client(ctx).rpc('whatsapp_relay_next_due')).data,
          drain: async () => { sent.push(...await send(ctx)); },
        });
        assert.equal(rounds, 1);
        assert.equal(sent.length, 2);
        assert.match(texts(sent)[0], /See you at ten/);
        assert.equal(texts(sent)[1], confirm.payload.sentLine);
        assert.match(texts(sent)[1], /^Sent to .+ ✓/);
        assert.equal((await c.vendorWa.tap(confirm.payload.buttons[0].id)).text, 'It already went to them, so it cannot be cancelled.');
        assert.equal((await client(ctx).rpc('whatsapp_relay_next_due')).data, null);
      } finally { await c.close(); }
    },
  },
  {
    name: 'With 0 seconds it goes at once and there is no Cancel button',
    async run(ctx) {
      const c = await world(ctx);
      try {
        await ctx.admin.query('delete from public.whatsapp_outbox');
        await setting(ctx, 0);
        const said = await c.vendorWa.say('Now please');
        assert.match(line(said), /^Sent to .+ ✓$/);
        assert.ok(!answer(said).some((r) => r.payload.buttons));
        const sent = texts(await send(ctx));
        assert.equal(sent.length, 2);
        assert.ok(sent.some((t) => /Now please/.test(t)));
        assert.equal((await send(ctx)).length, 0, 'no second line');
      } finally { await setting(ctx, 10); await c.close(); }
    },
  },
  {
    name: 'A message typed in the app and a booking notice do not wait',
    async run(ctx) {
      const c = await world(ctx);
      try {
        await ctx.admin.query('delete from public.whatsapp_outbox');
        await call(ctx.as, user(c.buyerUser), "select public.conversation_send($1, 'From the app')", [c.conversationId]);
        assert.equal((await relay(ctx)).wait, null);
        assert.ok(texts(await send(ctx)).some((t) => /From the app/.test(t)));
        const x = await bookingWorld(ctx);
        await quiet(ctx, x.w.buyer, false); await quiet(ctx, x.vendor.userId, false);
        await ctx.admin.query('delete from public.whatsapp_outbox');
        await sendBooking(ctx, x, 'inspection_fee_paid');
        assert.equal((await row(ctx, 'select count(*)::int as n from public.whatsapp_outbox where not_before is not null')).n, 0);
      } finally { await c.close(); }
    },
  },
  {
    name: 'The functions are for their callers only, and migration 521 rolls back and applies again',
    async run(ctx) {
      const can = async (role, fn) => (await row(ctx, `select has_function_privilege('${role}', 'public.${fn}', 'execute') as ok`)).ok;
      for (const fn of ['whatsapp_window_code_use(uuid, text, text)', 'whatsapp_relay_with_undo(text, jsonb)', 'whatsapp_relay_next_due()']) {
        assert.deepEqual([await can('anon', fn), await can('authenticated', fn), await can('service_role', fn)], [false, false, true], fn);
      }
      assert.deepEqual([await can('anon', 'whatsapp_window_code(text)'), await can('authenticated', 'whatsapp_window_code(text)')], [false, true]);
      await assert.rejects(call(ctx.as, user(null), 'select * from public.whatsapp_window_codes'), /permission denied|not_signed_in/);
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000521_window_code_and_relay_undo${end}`, import.meta.url), 'utf8');
      const body = async () => (await row(ctx, "select md5(string_agg(pg_get_functiondef(p), '' order by p::text)) as h from unnest(array['public.whatsapp_relay_cancel(uuid,uuid)','public.whatsapp_takeover_class(text,jsonb)']::regprocedure[]) p")).h;
      const now = await body();
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select to_regclass('public.whatsapp_window_codes') as t")).t, null);
      assert.notEqual(await body(), now);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.equal(await body(), now);
    },
  },
];
