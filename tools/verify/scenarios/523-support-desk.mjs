/** Scenario 523: the support desk (migration 447), for the person and for staff. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { addQuote, call, choose, makeWorld, newBuyer, pay } from '../p13x-fixtures.mjs';
import { withSetting } from '../p44-fixtures.mjs';

export const title = 'Support desk: categories with a payment, unread, reopen, rating, private notes, assignment, joining, target times and finance';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000447_support_desk${ext}`, import.meta.url), 'utf8');
const rpc = async (ctx, who, text, params = []) => (await call(ctx.as, who, `select ${text} as r`, params)).rows[0].r;
const one = async (ctx, text, params = []) => (await ctx.admin.query(text, params)).rows[0];
const ticket = (ctx, who, { mode = 'buyer', category = 'other', request = null, kind = null, money = null, subject = 'A question', message = 'How does this part work please?' } = {}) =>
  rpc(ctx, who, 'public.submit_support_ticket($1, $2, $3, $4, $5, $6, $7)', [mode, category, request, kind, money, subject, message]).then((r) => r.id);
const mine = async (ctx, who, id, mode = 'buyer') => (await rpc(ctx, who, 'public.list_my_support_cases($1)', [mode])).find((c) => c.id === id);
const reply = (ctx, who, id, body = 'Thank you, here is more.', kind = 'ticket') => rpc(ctx, who, 'public.support_case_reply($1, $2, $3)', [kind, id, body]);
const status = (ctx, who, id, next) => rpc(ctx, who, 'public.admin_set_ticket_status($1, $2)', [id, next]);
const FILTERS = ['p_status', 'p_kind', 'p_category', 'p_assignee', 'p_side', 'p_older_hours', 'p_search'];
const queue = (ctx, who, over = {}) => {
  const named = FILTERS.filter((f) => over[f] !== undefined);
  return rpc(ctx, who, `public.admin_support_queue(${named.map((f, i) => `${f} => $${i + 1}`).join(', ')})`, named.map((f) => over[f]));
};
let moneyTicket;
const uid = (who) => who.userId ?? who;
const desk = (ctx, id) => one(ctx, 'select * from public.support_desk where ticket_id = $1 or claim_id = $1', [id]);

export async function setup(ctx) {
  const w = await makeWorld(ctx, { policy: 'none' });
  const quote = await addQuote(ctx, w, { type: 'fixed', amount: 1800000 });
  const { bookingId } = await choose(ctx, w, quote);
  await pay(ctx, w.buyer, bookingId, 'service_payment');
  const staff = {};
  for (const r of ['super', 'operations', 'support', 'readonly', 'finance']) staff[r] = await createAdmin(ctx.admin, `admin_${r}`);
  return Object.assign(ctx, { w, quote, bookingId, buyer: w.buyer, vendor: quote.vendor, requestId: w.created.request_id, staff });
}

export const tests = [
  {
    name: 'a message names its booking and payment; only your own; the vendor picks a payout and never sees what the buyer paid',
    async run(ctx) {
      const money = await rpc(ctx, ctx.buyer, "public.support_money_options('buyer')");
      assert.equal(money.length, 1);
      const id = await ticket(ctx, ctx.buyer, { category: 'payment', request: ctx.requestId, kind: 'payment', money: money[0].id });
      const seen = await mine(ctx, ctx.buyer, id);
      assert.deepEqual([seen.category, seen.money.id, seen.money.amount_minor, seen.request_id], ['payment', money[0].id, money[0].amount_minor, ctx.requestId]);
      const staffSees = (await queue(ctx, ctx.staff.support)).cases.find((c) => c.id === id);
      assert.equal(staffSees.booking_id, ctx.bookingId);
      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(ticket(ctx, stranger, { kind: 'payment', money: money[0].id }), /payment_not_yours/);
      const theirs = await rpc(ctx, ctx.vendor, "public.support_money_options('vendor')");
      assert.ok(theirs.length > 0 && theirs.every((m) => m.kind === 'payout'));
      await assert.rejects(ticket(ctx, ctx.vendor, { mode: 'vendor', kind: 'payment', money: money[0].id }), /payment_not_yours/);
      moneyTicket = id;
    },
  },
  {
    name: 'a reply is unread until it is opened, waits for the right side, and tells the vendor\'s phone too',
    async run(ctx) {
      const id = await ticket(ctx, ctx.vendor, { mode: 'vendor' });
      assert.equal((await mine(ctx, ctx.vendor, id, 'vendor')).unread, false);
      assert.ok((await desk(ctx, id)).waiting_since);
      await reply(ctx, ctx.staff.support, id, 'What is the job number?');
      const d = await desk(ctx, id);
      assert.deepEqual([d.waiting_since, d.assignee], [null, uid(ctx.staff.support)], 'the first to answer has it');
      assert.equal((await mine(ctx, ctx.vendor, id, 'vendor')).unread, true);
      await assert.rejects(rpc(ctx, ctx.buyer, "public.support_case_read('ticket', $1)", [id]), /not_authorised/);
      await rpc(ctx, ctx.vendor, "public.support_case_read('ticket', $1)", [id]);
      assert.equal((await mine(ctx, ctx.vendor, id, 'vendor')).unread, false);
      assert.equal((await one(ctx, "select key from public.push_event_allowlist where event_type = 'support_case_reply' and mode = 'vendor'")).key, 'vendor_support_reply');
      await reply(ctx, ctx.vendor, id);
      assert.ok((await desk(ctx, id)).waiting_since);
    },
  },
  {
    name: 'a finished message can be opened again for the set days, and rated by its owner; a new round clears the rating',
    async run(ctx) {
      const id = await ticket(ctx, ctx.buyer);
      const rate = (who, score, note = null) => rpc(ctx, who, "public.support_rate('ticket', $1, $2, $3)", [id, score, note]);
      await assert.rejects(rate(ctx.buyer, 5), /not_finished/);
      await status(ctx, ctx.staff.support, id, 'closed');
      const seen = await mine(ctx, ctx.buyer, id);
      assert.deepEqual([seen.can_rate, seen.unread, Date.parse(seen.reopen_until) > Date.now()], [true, true, true]);
      await assert.rejects(rate(ctx.vendor, 5), /not_authorised/);
      await assert.rejects(rate(ctx.buyer, 6), /score_range/);
      await rate(ctx.buyer, 4, 'Quick and kind');
      assert.equal((await mine(ctx, ctx.buyer, id)).rating, 4);
      await assert.rejects(rpc(ctx, ctx.vendor, 'public.support_reopen($1)', [id]), /not_authorised/);
      await rpc(ctx, ctx.buyer, 'public.support_reopen($1)', [id]);
      await rpc(ctx, ctx.buyer, 'public.support_reopen($1)', [id]);
      assert.deepEqual([(await mine(ctx, ctx.buyer, id)).status, (await desk(ctx, id)).rating], ['open', null]);
      await status(ctx, ctx.staff.support, id, 'resolved');
      await ctx.admin.query("update public.support_desk set finished_at = now() - interval '8 days' where ticket_id = $1", [id]);
      await assert.rejects(rpc(ctx, ctx.buyer, 'public.support_reopen($1)', [id]), /reopen_ended/);
      await assert.rejects(reply(ctx, ctx.buyer, id), /reopen_ended/);
      await withSetting(ctx, 'support_reopen_days', 30, () => reply(ctx, ctx.buyer, id));
      assert.equal((await mine(ctx, ctx.buyer, id)).status, 'open');
    },
  },
  {
    name: 'private notes, who has it and target times never reach the person, by the page or by the table',
    async run(ctx) {
      const id = await ticket(ctx, ctx.buyer);
      await rpc(ctx, ctx.staff.operations, "public.admin_support_note('ticket', $1, 'Zebra: check the payout first')", [id]);
      await rpc(ctx, ctx.staff.operations, "public.admin_support_assign('ticket', $1, $2)", [id, uid(ctx.staff.support)]);
      const seen = await mine(ctx, ctx.buyer, id);
      assert.doesNotMatch(JSON.stringify(seen), /zebra/i);
      for (const key of ['notes', 'assignee', 'due_at', 'late', 'escalated', 'rating_note', 'waiting_since', 'linked']) assert.ok(!(key in seen), key);
      for (const table of ['support_desk', 'support_notes', 'support_ready_replies']) await assert.rejects(call(ctx.as, ctx.buyer, `select * from public.${table}`), /permission denied/);
      assert.match(JSON.stringify((await queue(ctx, ctx.staff.readonly)).cases.find((c) => c.id === id).notes), /Zebra/);
      const audit = (await ctx.admin.query('select action, payload from public.audit_log where record_id = $1 order by created_at', [id])).rows;
      assert.deepEqual(audit.map((a) => a.action).sort(), ['support_assigned', 'support_note_added']);
      assert.doesNotMatch(JSON.stringify(audit), /zebra/i);
      assert.equal((await one(ctx, "select count(*)::int as n from public.admin_notifications where type = 'assigned_to_you' and entity_id = $1", [id])).n, 1);
      await assert.rejects(rpc(ctx, ctx.staff.operations, "public.admin_support_assign('ticket', $1, $2)", [id, uid(ctx.buyer)]), /assignee_role/);
    },
  },
  {
    name: 'read-only staff change nothing, not even in the table; finance reads money messages only, adds a note and cannot reply',
    async run(ctx) {
      const { readonly, finance, support } = ctx.staff;
      const other = await ticket(ctx, ctx.buyer, { category: 'account' });
      for (const text of ["public.support_case_reply('ticket', $1, 'Hello there')", "public.admin_support_note('ticket', $1, 'Hello')", "public.admin_support_assign('ticket', $1)", "public.admin_set_ticket_status($1, 'closed')"]) {
        await assert.rejects(rpc(ctx, readonly, text, [other]), /permission_denied|not_authorised/);
      }
      await assert.rejects(call(ctx.as, readonly, "update public.support_tickets set status = 'closed' where id = $1", [other]), /permission denied/);
      const seen = await queue(ctx, finance, { p_status: 'all' });
      assert.deepEqual(seen.cases.map((c) => c.id), [moneyTicket]);
      assert.equal(seen.counts.open_disputes, 0);
      await rpc(ctx, finance, "public.admin_support_note('ticket', $1, 'The refund went out today')", [moneyTicket]);
      await assert.rejects(rpc(ctx, finance, "public.admin_support_note('ticket', $1, 'Hello')", [other]), /case_not_found/);
      await assert.rejects(reply(ctx, finance, moneyTicket), /not_authorised/);
      await assert.rejects(queue(ctx, ctx.buyer), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_support_queue()')), /permission denied/);
      await assert.rejects(rpc(ctx, support, "public.admin_save_ready_reply(null, 'Hi', 'Hello there')"), /permission_denied/);
      await assert.rejects(rpc(ctx, ctx.staff.operations, "public.admin_save_ready_reply(null, 'Hi', 'Your money is held in escrow')"), /wording_not_allowed/);
      await rpc(ctx, ctx.staff.operations, "public.admin_save_ready_reply(null, 'Greeting', 'Hello, how can we help?')");
      assert.ok((await queue(ctx, support)).replies.some((r) => r.title === 'Greeting'));
    },
  },
  {
    name: 'the queue filters by status, type, category, side, age and owner, and searches the words without storing them',
    async run(ctx) {
      const { support } = ctx.staff;
      const id = await ticket(ctx, ctx.vendor, { mode: 'vendor', category: 'account', subject: 'Walrus question' });
      const ids = async (over) => (await queue(ctx, support, over)).cases.map((c) => c.id);
      assert.deepEqual(await ids({ p_search: 'WALRUS' }), [id]);
      assert.deepEqual(await ids({ p_search: `SP-${id.replace(/-/g, '').slice(0, 6)}` }), [id]);
      assert.deepEqual(await ids({ p_search: '100%' }), []);
      assert.ok((await ids({ p_category: 'account', p_side: 'vendor' })).includes(id));
      assert.ok(!(await ids({ p_category: 'payment' })).includes(id));
      assert.ok(!(await ids({ p_kind: 'claim' })).includes(id));
      assert.ok(!(await ids({ p_older_hours: 5 })).includes(id));
      assert.ok((await ids({ p_assignee: 'none', p_status: 'waiting' })).includes(id));
      await rpc(ctx, support, "public.admin_support_assign('ticket', $1, $2)", [id, uid(support)]);
      assert.ok((await ids({ p_assignee: 'me' })).includes(id));
      assert.ok(!(await ids({ p_status: 'done' })).includes(id));
      assert.equal((await one(ctx, "select count(*)::int as n from public.audit_log where payload::text ilike '%walrus%'")).n, 0);
    },
  },
  {
    name: 'past the target time the owner is told once, later a super admin; an answer stops the clock; the pause between is a setting',
    async run(ctx) {
      const id = await ticket(ctx, ctx.buyer);
      const alerts = async () => (await ctx.admin.query("select audience_role, audience_admin_id, severity from public.admin_notifications where type = 'sla_breach' and entity_id = $1 order by created_at, severity desc", [id])).rows;
      const at = (hours) => ctx.admin.query("select public.support_run_timers(now() + make_interval(hours => $1))", [hours]);
      await at(7);
      assert.equal((await alerts()).length, 0);
      await at(9);
      await at(10);
      assert.deepEqual((await alerts()).map((a) => a.audience_role), ['admin_support']);
      await at(33);
      await at(34);
      assert.deepEqual((await alerts()).map((a) => a.audience_role).sort(), ['admin_super', 'admin_support']);
      assert.equal((await queue(ctx, ctx.staff.support)).cases.find((c) => c.id === id).escalated, true);
      await reply(ctx, ctx.staff.support, id, 'Sorry for the wait.');
      const d = await desk(ctx, id);
      assert.deepEqual([d.waiting_since, d.late_at, d.escalated_at], [null, null, null]);
      await at(500);
      assert.equal((await alerts()).length, 2);
      await assert.rejects(rpc(ctx, ctx.staff.super, 'public.support_run_timers()'), /permission denied/);
    },
  },
  {
    name: 'a message is linked to the same person\'s dispute or payment only, and joined with their other message, words and photos included',
    async run(ctx) {
      const { support } = ctx.staff;
      const dispute = (await rpc(ctx, ctx.buyer, "public.submit_support_case('buyer', 'dispute', $1, 'general', 'Not right', 'The unit still leaks water.')", [ctx.requestId])).id;
      const first = await ticket(ctx, ctx.buyer, { subject: 'First one' });
      const second = await ticket(ctx, ctx.buyer, { subject: 'Second one' });
      const foreign = await ticket(ctx, ctx.vendor, { mode: 'vendor' });
      const related = await rpc(ctx, support, 'public.admin_support_related($1)', [first]);
      assert.ok(related.claims.some((c) => c.id === dispute) && related.tickets.some((t) => t.id === second) && !related.tickets.some((t) => t.id === foreign));
      await rpc(ctx, support, "public.admin_support_link($1, 'claim', $2)", [first, dispute]);
      await rpc(ctx, support, "public.admin_support_link($1, 'payment', $2)", [first, related.money[0].id]);
      const cases = (await queue(ctx, support, { p_status: 'all' })).cases;
      assert.equal(cases.find((c) => c.id === first).linked.id, dispute);
      assert.deepEqual(cases.find((c) => c.id === dispute).linked_from.map((l) => l.id), [first]);
      await assert.rejects(rpc(ctx, support, "public.admin_support_link($1, 'claim', $2)", [foreign, first]), /not_same_person/);
      await assert.rejects(rpc(ctx, support, 'public.admin_support_join($1, $2)', [first, foreign]), /not_same_person/);
      await assert.rejects(rpc(ctx, support, 'public.admin_support_join($1, $1)', [first]), /not_same_person/);
      await reply(ctx, ctx.buyer, first, 'A walrus sat on it.');
      const start = await rpc(ctx, ctx.buyer, "public.support_start_photo('ticket', $1, 'image/jpeg')", [first]);
      await rpc(ctx, support, 'public.admin_support_join($1, $2)', [first, second]);
      const seen = await mine(ctx, ctx.buyer, second);
      assert.deepEqual(seen.messages.map((m) => m.body.split('\n')[0]), ['First one', 'A walrus sat on it.']);
      assert.equal((await one(ctx, 'select ticket_id from public.case_attachments where id = $1', [start.photo_id])).ticket_id, second);
      const old = await mine(ctx, ctx.buyer, first);
      assert.deepEqual([old.status, old.reopen_until, old.can_rate, /^SP-/.test(old.joined_ref)], ['closed', null, false, true]);
      await assert.rejects(rpc(ctx, ctx.buyer, 'public.support_reopen($1)', [first]), /reopen_ended/);
      await assert.rejects(status(ctx, support, first, 'open'), /joined/);
    },
  },
  {
    name: 'the rollback takes the desk away and leaves the messages; the migration runs again and fills the desk',
    async run(ctx) {
      const before = (await one(ctx, 'select count(*)::int as n from public.support_tickets')).n;
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal((await one(ctx, "select to_regclass('public.support_desk') as t")).t, null);
      assert.ok((await rpc(ctx, ctx.buyer, "public.list_my_support_cases('buyer')")).length > 0);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal((await one(ctx, 'select count(*)::int as n from public.support_tickets')).n, before);
      assert.equal((await one(ctx, 'select count(*)::int as n from public.support_desk where ticket_id is not null')).n, before);
      assert.ok((await rpc(ctx, ctx.buyer, "public.list_my_support_cases('buyer')")).every((c) => c.unread === false));
    },
  },
];
