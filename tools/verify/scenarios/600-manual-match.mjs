/** Scenario 600: staff match a waiting request by hand (migration 513). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createVendor, setLocked } from '../helpers.mjs';
import { makeWorld } from '../p13x-fixtures.mjs';
import { row, rpc, staff } from '../p44-fixtures.mjs';
import { requestDetailSchema } from '../../../packages/db/src/request-admin.ts';
import { pushEventByKey, pushEventFor } from '../../../supabase/functions/_shared/push-events.ts';

export const title = 'Match by hand: the button, the queue, the reasons, the rules nobody can set aside, kept leads, and no budget to a vendor';
const LOW = 4000000;
const TOP = 6123400;
const on = (ctx, enabled = true) => ctx.admin.query("update public.feature_switches set enabled = $1 where key = 'manual_match_enabled'", [enabled]);
const watch = (ctx) => ctx.admin.query('select public.watchdog_run_detectors()');
const stale = (ctx, id, hours = 30) => setLocked(ctx.admin, `update public.requests set created_at = now() - interval '${hours} hours' where id = $1`, [id]);
const match = (ctx, who, id, vendors, { reason = 'They do this work nearby', widen = false, related = null } = {}) =>
  rpc(ctx, who, 'select public.admin_send_match($1, $2, $3, $4, $5) as r', [id, vendors.map((v) => v.profileId), reason, widen, related]);
const leads = async (ctx, id) => (await row(ctx, 'select count(*)::int as n from public.vendor_leads where request_id = $1', [id])).n;

async function waiting(ctx) {
  const w = await makeWorld(ctx, { budgetMax: TOP });
  w.id = w.created.request_id;
  await stale(ctx, w.id);
  return w;
}
async function vendorFor(ctx, w, { areas = ['lagos:lekki'], cat = w.cat, svc = w.svc, status = 'approved' } = {}) {
  const v = await createVendor(ctx.admin, ctx.as, { status: 'pending_review' });
  await setLocked(ctx.admin, 'update public.vendor_profiles set category_slugs = array[$2], area_slugs = $3::text[], onboarding_data = $4, status = $5 where id = $1',
    [v.profileId, cat, areas, JSON.stringify({ serviceSlugsByCategory: { [cat]: [svc] } }), status]);
  return v;
}
const reasons = async (ctx, who, w, v, related = null) => (await rpc(ctx, who, 'select public.admin_match_candidates($1, $2) as r', [w.id, related])).vendors.find((x) => x.id === v.profileId);

export const tests = [
  {
    name: 'A request whose search never started opens for staff',
    async run(ctx) {
      await on(ctx);
      const w = await waiting(ctx);
      await ctx.admin.query('delete from public.missions where request_id = $1', [w.id]);
      await ctx.admin.query('set session_replication_role = replica');
      await ctx.admin.query("update public.requests set lifecycle = 'SUBMITTED' where id = $1", [w.id]);
      await ctx.admin.query('set session_replication_role = origin');
      const support = await staff(ctx, 'admin_support');
      assert.ok((await rpc(ctx, support, 'select public.admin_match_queue() as r')).rows.some((r) => r.id === w.id));
      const detail = requestDetailSchema.parse(await rpc(ctx, support, 'select public.admin_get_request($1) as r', [w.id]));
      assert.deepEqual([detail.mission, detail.is_waiting], [null, false]);
    },
  },
  {
    name: 'Off, nothing happens. On, the watchdog tells the right staff once, in the app, by push and by email, and never on WhatsApp',
    async run(ctx) {
      await on(ctx, false);
      const w = await waiting(ctx);
      const [ops, support, finance] = [await staff(ctx, 'admin_operations'), await staff(ctx, 'admin_support'), await staff(ctx, 'admin_finance')];
      const outbox = async () => (await row(ctx, 'select count(*)::int as n from public.whatsapp_outbox')).n;
      const before = await outbox();
      await watch(ctx);
      const open = () => row(ctx, 'select asked_at, offered_at, due_at from public.manual_matches where request_id = $1', [w.id]);
      assert.equal(await open(), undefined);
      assert.equal((await rpc(ctx, { userId: w.buyer }, 'select public.buyer_match_state($1) as r', [w.id])).state, 'hidden');
      await on(ctx);
      await watch(ctx);
      await watch(ctx);
      assert.ok((await open()).due_at);
      const told = async (who) => [
        (await row(ctx, "select count(*)::int as n from public.push_event_deliveries where user_id = $1 and event_key = 'staff_match_waiting'", [who.userId])).n,
        (await row(ctx, "select count(*)::int as n from public.desk_escalation_emails where dedupe_key like 'manual-match:%' and dedupe_key like '%' || $1", [who.userId])).n];
      assert.deepEqual([await told(ops), await told(support), await told(finance)], [[1, 1], [1, 1], [0, 0]]);
      assert.equal(await outbox(), before);
      assert.equal((await row(ctx, "select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'match.offer'", [w.buyer])).n, 1);
      assert.equal(pushEventFor('match.offer', 'buyer').key, 'buyer_match_offer');
      await setLocked(ctx.admin, "update public.manual_matches set due_at = now() - interval '1 hour' where request_id = $1", [w.id]);
      await watch(ctx);
      assert.equal((await rpc(ctx, support, 'select public.admin_match_queue() as r')).rows.find((r) => r.id === w.id).late, true);
    },
  },
  {
    name: 'The buyer sees the card after the wait, asks once with a note, and moves to the front. Other people and finance are refused',
    async run(ctx) {
      await on(ctx);
      const [first, second] = [await waiting(ctx), await waiting(ctx)];
      await stale(ctx, first.id, 200);
      const buyer = { userId: second.buyer };
      const state = (who = buyer) => rpc(ctx, who, 'select public.buyer_match_state($1) as r', [second.id]);
      assert.equal((await state()).state, 'offer');
      await stale(ctx, second.id, 3);
      assert.equal((await state()).state, 'hidden');
      await assert.rejects(rpc(ctx, buyer, 'select public.buyer_ask_match($1) as r', [second.id]), /not_open/);
      await stale(ctx, second.id, 30);
      await assert.rejects(state({ userId: first.buyer }), /not_authorised/);
      assert.equal((await rpc(ctx, buyer, "select public.buyer_ask_match($1, 'Any day this week') as r", [second.id])).state, 'asked');
      assert.equal((await rpc(ctx, buyer, "select public.buyer_ask_match($1, 'again') as r", [second.id])).state, 'asked');
      const support = await staff(ctx, 'admin_support');
      const queue = (await rpc(ctx, support, 'select public.admin_match_queue() as r')).rows.map((r) => r.id);
      assert.ok(queue.indexOf(second.id) < queue.indexOf(first.id), 'asked comes before older');
      const seen = await rpc(ctx, support, 'select public.admin_match_candidates($1) as r', [second.id]);
      assert.deepEqual([seen.note, seen.why], ['Any day this week', 'no_vendor']);
      const audit = await row(ctx, "select string_agg(payload::text, ' ') as t from public.audit_log where record_id = $1", [second.id]);
      assert.ok(!String(audit.t).includes('Any day this week'));
      for (const role of ['admin_finance', 'admin_readonly']) {
        const who = await staff(ctx, role);
        await assert.rejects(rpc(ctx, who, 'select public.admin_match_queue() as r'), /permission_denied/);
        await assert.rejects(match(ctx, who, second.id, [{ profileId: randomUUID() }]), /permission_denied/);
      }
    },
  },
  {
    name: 'Reasons are shown. Another area or a related service needs a tick and a reason, and both are recorded',
    async run(ctx) {
      await on(ctx);
      const w = await waiting(ctx);
      const support = await staff(ctx, 'admin_support');
      const far = await vendorFor(ctx, w, { areas: ['lagos:ikorodu'] });
      const other = await vendorFor(ctx, w, { svc: 'something-else' });
      await setLocked(ctx.admin, 'update public.vendor_profiles set blackout_dates = array[(now() at time zone $2)::date] where id = $1', [other.profileId, 'Africa/Lagos']);
      assert.ok((await reasons(ctx, support, w, far)).soft.includes('area'));
      const why = (await reasons(ctx, support, w, other)).soft;
      assert.ok(why.includes('service') && why.includes('not_open_today'));
      await assert.rejects(match(ctx, support, w.id, [far], { reason: '' }), /reason_required/);
      await assert.rejects(match(ctx, support, w.id, [far]), /widen_needed/);
      await assert.rejects(match(ctx, support, w.id, [other]), /related_needed/);
      assert.equal(await leads(ctx, w.id), 0);
      assert.equal((await match(ctx, support, w.id, [far, other], { widen: true, related: w.cat })).sent, 2);
      const log = await row(ctx, "select payload::text as t from public.audit_log where record_id = $1 and payload -> 'data' ->> 'action' = 'manual_match'", [w.id]);
      assert.match(log.t, /They do this work nearby/);
      assert.match(log.t, /"widened": true/);
      await ctx.admin.query("update public.price_settings set value_minor = 1 where key = 'match_max_vendors'");
      await assert.rejects(match(ctx, support, w.id, [await vendorFor(ctx, w), await vendorFor(ctx, w)]), /too_many_vendors/);
      await ctx.admin.query("update public.price_settings set value_minor = 5 where key = 'match_max_vendors'");
    },
  },
  ...[
    ['a vendor who is not approved', 'not_approved', async (ctx, w) => vendorFor(ctx, w, { status: 'pending_review' })],
    ['a suspended vendor', 'suspended', async (ctx, w) => vendorFor(ctx, w, { status: 'suspended' })],
    ['a vendor with a missing document for a regulated service', 'documents_missing', async (ctx, w) => {
      await ctx.admin.query(`update public.catalog_service_rules set regulated = true, required_documents = '[{"key": "permit", "label": "Permit"}]' where category_slug = $1 and service_slug = $2`, [w.cat, w.svc]);
      return vendorFor(ctx, w);
    }],
    ['a vendor the buyer blocked', 'blocked', async (ctx, w) => {
      const v = await vendorFor(ctx, w);
      await ctx.admin.query("insert into public.chat_blocks (blocker_key, blocked_key, blocker_role, source) values ($1, $2, 'buyer', 'app')", [`u:${w.buyer}`, `v:${v.profileId}`]);
      return v;
    }],
  ].map(([who, code, make]) => ({
    name: `Nobody can set this aside, not even a super admin: ${who}`,
    async run(ctx) {
      await on(ctx);
      const w = await waiting(ctx);
      const boss = await staff(ctx, 'admin_super');
      const good = await vendorFor(ctx, w);
      const v = await make(ctx, w);
      assert.ok((await reasons(ctx, boss, w, v)).hard.includes(code));
      if (code !== 'documents_missing') await assert.rejects(match(ctx, boss, w.id, [good, v], { widen: true, related: w.cat }), new RegExp(`not_allowed: ${code}`));
      await assert.rejects(match(ctx, boss, w.id, [v], { widen: true, related: w.cat }), new RegExp(`not_allowed: ${code}`));
      assert.equal(await leads(ctx, w.id), 0, 'one that is not allowed stops the whole match');
      const direct = await ctx.admin.query('select public.supply_send_team_lead($1, $2) as r', [w.id, v.profileId]);
      assert.equal(direct.rows[0].r.reason, 'not_allowed', 'the sending function refuses too');
    },
  })),
  {
    name: 'The buyer’s budget, ceiling and note never reach the vendor. The label is in the app and the push, and the WhatsApp alert has none',
    async run(ctx) {
      await on(ctx);
      const w = await waiting(ctx);
      await setLocked(ctx.admin, "update public.requests set need_payload = need_payload || jsonb_build_object('negotiation', jsonb_build_object('ceilingMinor', $2::int)) where id = $1", [w.id, TOP]);
      await rpc(ctx, { userId: w.buyer }, "select public.buyer_ask_match($1, 'Secret note ZQX') as r", [w.id]);
      const v = await vendorFor(ctx, w);
      const res = await match(ctx, await staff(ctx, 'admin_support'), w.id, [v]);
      assert.equal(res.sent, 1);
      const all = [];
      for (const [table, where] of [['vendor_leads', 'vendor_profile_id = $1'], ['request_matches', 'vendor_profile_id = $1'], ['mission_candidates', 'vendor_profile_id = $1'], ['lead_delivery_attempts', 'vendor_profile_id = $1']]) {
        all.push((await row(ctx, `select coalesce(json_agg(t), '[]')::text as t from public.${table} t where ${where}`, [v.profileId])).t);
      }
      all.push((await row(ctx, "select coalesce(json_agg(t), '[]')::text as t from public.notifications t where user_id = $1", [v.userId])).t);
      const list = await rpc(ctx, v, 'select public.vendor_list_leads() as r');
      const lead = await rpc(ctx, v, 'select public.vendor_get_lead($1) as r', [list[0].id]);
      all.push(JSON.stringify(list), JSON.stringify(lead));
      for (const secret of [String(TOP), String(LOW), '61,234', '61234', '40,000', 'ZQX', 'eiling', 'udget']) for (const text of all) assert.ok(!text.includes(secret), `${secret} in ${text.slice(0, 200)}`);
      assert.deepEqual([list[0].matched_by_team, lead.matched_by_team], [true, true]);
      const notice = await row(ctx, "select title from public.notifications where user_id = $1 and event_type = 'vendor_lead'", [v.userId]);
      assert.equal(notice.title, 'Matched by the AskAlert team');
      const push = await row(ctx, "select event_key from public.push_event_deliveries where user_id = $1 and event_key like 'vendor%lead'", [v.userId]);
      assert.match(pushEventByKey(push.event_key).title, /AskAlert team/);
      assert.equal(pushEventByKey(push.event_key).quietExempt, false, 'quiet hours still apply to the push');
      for (const file of ['packages/channels/src/whatsapp/vendor-lead-delivery.ts', 'packages/channels/src/whatsapp/templates/types.ts']) {
        assert.ok(!/matched by the askalert team/i.test(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8')));
      }
      assert.equal((await row(ctx, "select count(*)::int as n from public.whatsapp_outbox where payload::text ilike '%askalert team%'")).n, 0);
      assert.equal((await rpc(ctx, { userId: w.buyer }, 'select public.buyer_match_state($1) as r', [w.id])).state, 'hidden', 'a fresh lead: the card goes');
      const stats = await rpc(ctx, await staff(ctx, 'admin_support'), 'select public.admin_match_stats() as r');
      assert.ok(stats.matched >= 1);
    },
  },
  {
    name: 'With nobody to ask, the lead is kept for a prospect: they see it only after approval, and it ends by itself',
    async run(ctx) {
      await on(ctx);
      const ops = await staff(ctx, 'admin_operations');
      const [w, booked, old] = [await waiting(ctx), await waiting(ctx), await waiting(ctx)];
      const { id: prospect } = await rpc(ctx, ops, "select public.admin_save_prospect(null, jsonb_build_object('source', 'trade_shop', 'category', $1::text)) as r", [w.cat]);
      const { ref } = await rpc(ctx, ops, 'select public.admin_get_prospect($1) as r', [prospect]);
      const keep = (who, id) => rpc(ctx, who, "select public.admin_reserve_lead($1, $2, 'Joining this week') as r", [id, ref]);
      await assert.rejects(keep(await staff(ctx, 'admin_support'), w.id), /permission_denied/);
      for (const id of [w.id, booked.id, old.id]) await keep(ops, id);
      await assert.rejects(keep(ops, w.id), /already_reserved/);
      const v = await vendorFor(ctx, w, { status: 'pending_review' });
      await ctx.admin.query('update public.prospects set vendor_profile_id = $2 where id = $1', [prospect, v.profileId]);
      const run = () => ctx.admin.query('select public.supply_demand_run()');
      const status = async (id) => (await row(ctx, 'select status from public.lead_reservations where request_id = $1', [id])).status;
      await setLocked(ctx.admin, "update public.requests set status = 'cancelled' where id = $1", [booked.id]);
      await ctx.admin.query("update public.lead_reservations set expires_at = now() - interval '1 minute' where request_id = $1", [old.id]);
      await run();
      assert.deepEqual([await status(w.id), await status(booked.id), await status(old.id)], ['open', 'cancelled', 'expired']);
      assert.deepEqual(await rpc(ctx, v, 'select public.vendor_list_leads() as r'), []);
      await setLocked(ctx.admin, "update public.vendor_profiles set status = 'approved' where id = $1", [v.profileId]);
      await run();
      assert.equal(await status(w.id), 'sent');
      const mine = await rpc(ctx, v, 'select public.vendor_list_leads() as r');
      assert.deepEqual([mine.length, mine[0].request_id, mine[0].matched_by_team], [1, w.id, true]);
      await on(ctx, false);
      await assert.rejects(match(ctx, ops, old.id, [v]), /switched_off/);
    },
  },
];
