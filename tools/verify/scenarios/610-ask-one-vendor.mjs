/** Scenario 610: "Ask <vendor>" and "Send to more vendors" (migration 524). Plug Track stays off throughout. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { row, rpc, withSetting } from '../p44-fixtures.mjs';
import { makeWorld, newBuyer } from '../p13x-fixtures.mjs';
import { createVendor } from '../helpers.mjs';

export const title = 'Ask one vendor: only that vendor gets it, the buyer opens it to others, one notice when nobody answers, and a paused vendor cannot be asked (migration 524)';
export const ownDatabase = true;
export const setup = async (ctx) => {
  await ctx.admin.query(`insert into public.app_settings (key, value) values ('requests.leads_live', '{"enabled": true}') on conflict (key) do update set value = excluded.value`);
  return {};
};

const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000524_ask_one_vendor${end}`, import.meta.url), 'utf8');
const admin = (ctx, sql, args) => ctx.admin.query(sql, args);
const set = async (ctx, id, fields) => {
  await admin(ctx, "select set_config('askalert.vendor_internal', 'on', false)");
  for (const [k, v] of Object.entries(fields)) await admin(ctx, `update public.vendor_profiles set ${k} = $2 where id = $1`, [id, v]);
  await admin(ctx, "select set_config('askalert.vendor_internal', '', false)");
};
async function vendorIn(ctx, cat, { areas = ['lagos:lekki'], services } = {}) {
  const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
  await set(ctx, v.profileId, { category_slugs: [cat], area_slugs: areas, ...(services ? { onboarding_data: JSON.stringify({ serviceSlugsByCategory: { [cat]: services } }) } : {}) });
  return v;
}
const ask = (ctx, w, buyer, vendorId, { title = 'AC servicing', service = w.svc } = {}) =>
  rpc(ctx, buyer, "select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, 4000000, 6000000) as r", [w.cat, JSON.stringify({
    title, involvement: 'relay', structured: { typeSlug: 't1', items: [{ serviceSlug: service, quantity: 1, attributes: {} }], ...(vendorId ? { askVendor: vendorId } : {}) } })]);
const leads = async (ctx, id) => (await admin(ctx, 'select vendor_profile_id as v from public.vendor_leads where request_id = $1', [id])).rows.map((r) => r.v);
const direct = async (ctx, buyer, id) => (await rpc(ctx, buyer, 'select public.buyer_request_vendors($1) as r', [id])).direct;
const notices = async (ctx, id) => (await admin(ctx, "select title, body, url, user_id from public.notifications where event_type = 'direct_request_waiting' and data->>'request_id' = $1", [id])).rows;
const prompts = async (ctx) => (await row(ctx, 'select public.direct_request_prompts() as r')).r;
const seesLead = async (ctx, v, id) => JSON.stringify(await rpc(ctx, v, 'select public.vendor_list_leads() as r')).split(id).length > 1;
async function scene(ctx, others = 2) {
  const w = await makeWorld(ctx);
  const chosen = await vendorIn(ctx, w.cat);
  const rest = [];
  for (let i = 0; i < others; i += 1) rest.push(await vendorIn(ctx, w.cat));
  const buyer = await newBuyer(ctx.admin);
  return { w, chosen, rest, buyer };
}

export const tests = [
  {
    name: 'with Plug Track off, the request reaches the chosen vendor only; others cannot see it, staff cannot add them, and no later search adds them',
    async run(ctx) {
      assert.equal((await row(ctx, "select public.feature_on('plug_enabled') as r")).r, false);
      const { w, chosen, rest, buyer } = await scene(ctx);
      const made = await ask(ctx, w, buyer, chosen.profileId);
      assert.deepEqual(await leads(ctx, made.request_id), [chosen.profileId]);
      assert.equal(await seesLead(ctx, chosen, made.request_id), true);
      assert.equal(await seesLead(ctx, rest[0], made.request_id), false);
      const d = await direct(ctx, buyer, made.request_id);
      assert.deepEqual([d.vendor_id, d.state, d.opened_at], [chosen.profileId, 'waiting', null]);
      const kept = await row(ctx, 'select source, commission_pct from public.request_direct_vendors where request_id = $1', [made.request_id]);
      assert.deepEqual(kept, { source: 'ask', commission_pct: null }, 'the ordinary commission applies');
      await admin(ctx, 'select public.request_run_matching($1)', [made.request_id]);
      await admin(ctx, "select public.request_widen_search($1, 'test')", [made.request_id]);
      await admin(ctx, 'select public.request_outreach_wave($1, 2)', [made.request_id]);
      const added = (await row(ctx, "select public.supply_send_lead($1, $2, '[]'::jsonb) as r", [made.request_id, rest[0].profileId])).r;
      assert.equal(added.ok, false);
      await assert.rejects(rpc(ctx, w.ops, "select public.admin_add_request_vendor($1, $2, 'A reason that is long enough') as r", [made.request_id, rest[0].profileId]), /buyer_chose_one/);
      assert.deepEqual(await leads(ctx, made.request_id), [chosen.profileId]);
    },
  },
  {
    name: 'it takes one request from the allowance like any other, and the same request to another vendor is not taken for a repeat',
    async run(ctx) {
      const { w, chosen, rest, buyer } = await scene(ctx, 1);
      const used = async (b) => (await row(ctx, "select count(*)::int as n from public.usage_events where user_id::text = $1 and type = 'request'", [b])).n;
      const plain = await newBuyer(ctx.admin);
      await ask(ctx, w, plain, null);
      const first = await ask(ctx, w, buyer, chosen.profileId);
      assert.equal(await used(buyer), await used(plain));
      const again = await ask(ctx, w, buyer, chosen.profileId);
      assert.equal(again.request_id, first.request_id, 'sent twice by a double tap');
      const before = await used(buyer);
      assert.notEqual((await ask(ctx, w, buyer, rest[0].profileId)).request_id, first.request_id);
      assert.ok((await used(buyer)) >= before);
    },
  },
  {
    name: 'only what the vendor offers, only where they work: one service, several, and a vendor with no list is taken to do all of the category',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const buyer = await newBuyer(ctx.admin);
      const see = (v) => rpc(ctx, buyer, 'select public.my_ask_vendor($1) as r', [v.profileId]);
      const one = await vendorIn(ctx, w.cat, { services: [w.svc] });
      const many = await vendorIn(ctx, w.cat, { services: [w.svc, 'something-else'] });
      const all = await vendorIn(ctx, w.cat);
      const other = await vendorIn(ctx, w.cat, { services: ['something-else'] });
      const far = await vendorIn(ctx, w.cat, { areas: ['lagos:ikeja'] });
      const none = await vendorIn(ctx, w.cat);
      await set(ctx, none.profileId, { category_slugs: [] });
      assert.deepEqual((await see(one)).offers, { [w.cat]: [w.svc] });
      assert.equal((await see(many)).offers[w.cat].length, 2);
      assert.deepEqual((await see(all)).offers, { [w.cat]: null });
      assert.deepEqual((await see(one)).areas, ['lagos:lekki']);
      assert.deepEqual(await see(none), { open: false });
      for (const v of [one, many, all]) assert.ok((await ask(ctx, w, await newBuyer(ctx.admin), v.profileId)).request_id);
      await assert.rejects(ask(ctx, w, buyer, other.profileId), /vendor_other_service/);
      await assert.rejects(ask(ctx, w, buyer, far.profileId), /vendor_other_area/);
      await assert.rejects(ask(ctx, w, buyer, none.profileId), /vendor_not_open/);
    },
  },
  {
    name: 'a paused, blocked or unknown vendor and your own profile cannot be asked, all with the same answer, and nothing is created',
    async run(ctx) {
      const { w, chosen, rest, buyer } = await scene(ctx, 1);
      await set(ctx, chosen.profileId, { status: 'suspended' });
      await admin(ctx, "insert into public.chat_blocks (blocker_key, blocker_role, blocked_key, source) values ($1, 'buyer', $2, 'app')", [`u:${rest[0].userId}`, `u:${buyer}`]);
      const unknown = '00000000-0000-4000-8000-000000000000';
      for (const id of [chosen.profileId, rest[0].profileId, unknown]) {
        assert.deepEqual(await rpc(ctx, buyer, 'select public.my_ask_vendor($1) as r', [id]), { open: false });
        await assert.rejects(ask(ctx, w, buyer, id), /vendor_not_open/);
      }
      await assert.rejects(ask(ctx, w, buyer, 'x'), /vendor_not_open/);
      assert.deepEqual(await rpc(ctx, rest[0], 'select public.my_ask_vendor($1) as r', [rest[0].profileId]), { open: false });
      assert.equal((await row(ctx, 'select count(*)::int as n from public.requests where buyer_user_id = $1', [buyer])).n, 0);
    },
  },
  {
    name: 'Send to more vendors: others get it, the first vendor stays, no request is taken from the allowance, and tapping twice does nothing more',
    async run(ctx) {
      const { w, chosen, rest, buyer } = await scene(ctx);
      const made = await ask(ctx, w, buyer, chosen.profileId);
      const used = async () => (await row(ctx, 'select count(*)::int as n from public.usage_events where user_id::text = $1', [buyer])).n;
      const before = await used();
      await assert.rejects(rpc(ctx, await newBuyer(ctx.admin), 'select public.buyer_open_request($1) as r', [made.request_id]), /not_authorised/);
      const cap = (await row(ctx, 'select public.request_vendor_cap($1) as r', [buyer])).r;
      const res = await rpc(ctx, buyer, 'select public.buyer_open_request($1) as r', [made.request_id]);
      assert.ok(res.ok && res.matched >= 1 && res.opened_at, JSON.stringify(res));
      const now = await leads(ctx, made.request_id);
      assert.ok(now.includes(chosen.profileId) && now.length > 1, JSON.stringify([cap, now]));
      assert.ok(now.length <= cap, 'never more vendors than the plan allows');
      assert.equal(await used(), before);
      assert.ok((await direct(ctx, buyer, made.request_id)).opened_at);
      const twice = await rpc(ctx, buyer, 'select public.buyer_open_request($1) as r', [made.request_id]);
      assert.equal(twice.already, true);
      assert.equal((await leads(ctx, made.request_id)).length, now.length);
      assert.equal((await row(ctx, 'select lifecycle::text as l from public.requests where id = $1', [made.request_id])).l, 'OUTREACH');
      assert.ok(rest.some((v) => now.includes(v.profileId)));
    },
  },
  {
    name: 'opened when nobody else fits: it says so and the first vendor’s quote stays; an ended request and a market request cannot be opened',
    async run(ctx) {
      const { w, chosen, buyer } = await scene(ctx, 0);
      for (const v of (await admin(ctx, 'select id from public.vendor_profiles where $1 = any (category_slugs) and id <> $2', [w.cat, chosen.profileId])).rows) await set(ctx, v.id, { status: 'suspended' });
      const made = await ask(ctx, w, buyer, chosen.profileId);
      const lead = (await row(ctx, 'select id from public.vendor_leads where request_id = $1', [made.request_id])).id;
      await rpc(ctx, chosen, "select public.vendor_send_quote($1, 'custom', 4500000, '{}'::jsonb, 'Job', null, 48, 'app') as r", [lead]);
      const life = async () => (await row(ctx, 'select lifecycle::text as l from public.requests where id = $1', [made.request_id])).l;
      const before = await life();
      assert.equal((await direct(ctx, buyer, made.request_id)).state, 'answered');
      assert.equal((await rpc(ctx, buyer, 'select public.buyer_open_request($1) as r', [made.request_id])).matched, 0);
      assert.equal(await life(), before);
      assert.equal((await rpc(ctx, buyer, 'select public.buyer_request_vendors($1) as r', [made.request_id])).cards.length, 1);
      const market = await ask(ctx, w, await newBuyer(ctx.admin).then((b) => (w.b2 = b)), null);
      assert.equal(await direct(ctx, w.b2, market.request_id), null);
      await assert.rejects(rpc(ctx, w.b2, 'select public.buyer_open_request($1) as r', [market.request_id]), /not_one_vendor/);
      const gone = await ask(ctx, w, buyer, chosen.profileId, { title: 'Another' }).catch(() => null);
      const id = gone?.request_id ?? made.request_id;
      await admin(ctx, 'update public.request_direct_vendors set opened_at = null where request_id = $1', [id]);
      await admin(ctx, `begin; set local session_replication_role = replica; update public.requests set lifecycle = 'EXPIRED' where id = '${id}'; commit;`);
      await assert.rejects(rpc(ctx, buyer, 'select public.buyer_open_request($1) as r', [id]), /not_reopenable/);
    },
  },
  {
    name: 'one notice after the time set, or at once after a no; none while waiting, after an answer, once opened, or for an ended request',
    async run(ctx) {
      const { w, chosen, buyer } = await scene(ctx, 1);
      const older = (id, hours) => admin(ctx, 'update public.request_direct_vendors set created_at = created_at - make_interval(hours => $2) where request_id = $1', [id, hours]);
      const late = (await ask(ctx, w, buyer, chosen.profileId)).request_id;
      await prompts(ctx);
      assert.equal((await notices(ctx, late)).length, 0, 'still waiting');
      await older(late, 11);
      await prompts(ctx);
      assert.equal((await notices(ctx, late)).length, 0);
      await withSetting(ctx, 'direct_request_prompt_hours', 6, async () => assert.equal((await direct(ctx, buyer, late)).state, 'late'));
      await older(late, 2);
      assert.equal(await prompts(ctx), 1);
      await prompts(ctx);
      const [n, ...more] = await notices(ctx, late);
      assert.equal(more.length, 0);
      assert.equal(n.user_id, buyer);
      assert.match(n.title, /has not replied yet$/);
      assert.equal(n.body, 'Send it to more vendors?');
      assert.ok(n.url.endsWith(late));

      const no = (await ask(ctx, w, await newBuyer(ctx.admin), chosen.profileId)).request_id;
      await admin(ctx, "update public.vendor_leads set status = 'declined' where request_id = $1", [no]);
      await prompts(ctx);
      assert.match((await notices(ctx, no))[0].title, /cannot take this one$/);

      for (const end of ['answered', 'ended', 'opened']) {
        const b = await newBuyer(ctx.admin);
        const id = (await ask(ctx, w, b, chosen.profileId)).request_id;
        await older(id, 20);
        if (end === 'answered') await rpc(ctx, chosen, "select public.vendor_send_quote((select id from public.vendor_leads where request_id = $1), 'custom', 4500000, '{}'::jsonb, 'Job', null, 48, 'app') as r", [id]);
        if (end === 'ended') await admin(ctx, `begin; set local session_replication_role = replica; update public.requests set lifecycle = 'CANCELLED' where id = '${id}'; commit;`);
        if (end === 'opened') await rpc(ctx, b, 'select public.buyer_open_request($1) as r', [id]);
        await prompts(ctx);
        assert.equal((await notices(ctx, id)).length, 0, end);
      }
      assert.equal((await row(ctx, 'select count(*)::int as n from public.request_direct_vendors where opened_at is null and prompted_at is null and created_at < now() - interval $$13 hours$$')).n, 0, 'nothing is read again and again');
    },
  },
  {
    name: 'a buyer sees only their own saved vendors; a paused one stays, marked as not available, and a blocked one is gone',
    async run(ctx) {
      const { chosen, rest, buyer } = await scene(ctx, 2);
      const other = await newBuyer(ctx.admin);
      const save = (who, v) => rpc(ctx, who, 'select public.buyer_save_vendor($1, true) as r', [v.profileId]);
      await save(buyer, chosen); await save(buyer, rest[0]); await save(other, rest[1]);
      const list = (who) => rpc(ctx, who, 'select public.buyer_saved_vendors() as r');
      assert.deepEqual((await list(buyer)).map((c) => [c.vendor_id, c.can_ask]).sort(), [[chosen.profileId, true], [rest[0].profileId, true]].sort());
      assert.deepEqual((await list(other)).map((c) => c.vendor_id), [rest[1].profileId]);
      await set(ctx, chosen.profileId, { status: 'suspended' });
      assert.equal((await list(buyer)).find((c) => c.vendor_id === chosen.profileId).can_ask, false);
      await admin(ctx, "insert into public.chat_blocks (blocker_key, blocker_role, blocked_key, source) values ($1, 'buyer', $2, 'app')", [`u:${buyer}`, `u:${rest[0].userId}`]);
      assert.deepEqual((await list(buyer)).map((c) => c.vendor_id), [chosen.profileId]);
      const page = await rpc(ctx, other, 'select public.vendor_public_page($1) as r', [rest[1].profileId]);
      assert.equal(page.can_ask, true);
      assert.ok(page.joined && page.offers);
    },
  },
  {
    name: 'who may call what, and the rollback and the migration both run again',
    async run(ctx) {
      const can = async (role, fn) => (await row(ctx, 'select has_function_privilege($1, $2, $3) as r', [role, fn, 'execute'])).r;
      for (const fn of ['public.my_ask_vendor(uuid)', 'public.buyer_open_request(uuid)']) assert.deepEqual([await can('anon', fn), await can('authenticated', fn)], [false, true], fn);
      for (const fn of ['public.ask_vendor_open(uuid,uuid)', 'public.vendor_offers(uuid)', 'public.request_set_ask_vendor(uuid,text)', 'public.request_direct_state(uuid)', 'public.direct_request_prompts()']) {
        assert.deepEqual([await can('anon', fn), await can('authenticated', fn)], [false, false], fn);
      }
      const { w, chosen, buyer } = await scene(ctx, 1);
      const id = (await ask(ctx, w, buyer, chosen.profileId)).request_id;
      await admin(ctx, file('rollbacks', '.down.sql'));
      assert.ok((await row(ctx, 'select opened_at from public.request_direct_vendors where request_id = $1', [id])).opened_at);
      assert.equal((await ask(ctx, w, await newBuyer(ctx.admin), chosen.profileId)).ok ?? true, true, 'the old path ignores the new field');
      await admin(ctx, file('migrations', '.sql'));
      const made = await ask(ctx, w, await newBuyer(ctx.admin), chosen.profileId);
      assert.deepEqual(await leads(ctx, made.request_id), [chosen.profileId]);
    },
  },
];
