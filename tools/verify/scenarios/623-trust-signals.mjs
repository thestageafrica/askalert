/** Scenario 623: trust signals, ranked flags and safe automatic actions (migration 539). */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { attach, brief, clearedFriend, person, plugOff, plugOn, refresh, referrer, service, verify, wallet } from '../p45-fixtures.mjs';
import { agree, card, clean, liveCampaign, setDraw, tickets, toFreeze, campaign } from '../p46-fixtures.mjs';
import { laterOff, laterOn } from '../p47-fixtures.mjs';

export const title = 'Trust signals: each rule with a true and a false case, watching blocks nothing, rewards wait and open with the same amount, roles, masking, clean-up';
export const ownDatabase = true;

const flip = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);
const hash = () => randomBytes(32).toString('hex');
const ABOUT = { browser: 'Chrome', os: 'Android', lang: 'en-NG', zone: 'Africa/Lagos', screen: 'small', country: 'NG', network: 'MTN' };
let n = 10;
const ip = () => `102.89.${(n += 1) % 250}.7`;
const note = (ctx, kind, who, { device = hash(), addr = ip(), ipHash = null, about = {} } = {}) =>
  service(ctx, 'select public.trust_note($1, $2, $3, $4, $5, $6) as r', [kind, who?.userId ?? null, device, addr, ipHash ?? `ip-${addr}`, JSON.stringify({ ...ABOUT, ...about })]);
const older = (ctx, who, days) => ctx.admin.query('update auth.users set created_at = now() - make_interval(days => $2) where id = $1', [who.userId, days]);
const run = (ctx) => service(ctx, 'select public.trust_run() as r');
const flags = async (ctx, rule, who = null) => (await ctx.admin.query(
  'select f.* from public.trust_flags f where f.rule = $1 and ($2::uuid is null or exists (select 1 from public.trust_flag_people p where p.flag_id = f.id and p.user_id = $2)) order by f.first_at', [rule, who?.userId ?? null])).rows;
const held = async (ctx, who) => (await row(ctx, 'select public.trust_held($1) as r', [who.userId])).r;
const decide = (ctx, who, id, what, reason = 'Looked at it by phone', days = 30) => rpc(ctx, who, 'select public.admin_trust_decide($1, $2, $3, $4) as r', [id, what, reason, days]);
const fresh = async (ctx) => {
  for (const t of ['trust_holds', 'trust_blocks', 'trust_step_ups', 'trust_safe', 'trust_flags', 'trust_events', 'trust_banks', 'account_restrictions', 'account_states']) await ctx.admin.query(`delete from public.${t}`);
  await ctx.admin.query("delete from public.app_settings where key = 'trust.last_run'");
};
/** Several people on one device. */
const house = async (ctx, count, { days = 60, kind = 'sign_in' } = {}) => {
  const device = hash();
  const people = [];
  for (let i = 0; i < count; i += 1) {
    const who = await person(ctx);
    if (days) await older(ctx, who, days);
    await note(ctx, kind, who, { device });
    people.push(who);
  }
  return { device, people };
};

export async function setup(ctx) {
  await flip(ctx, 'trust_enabled', true);
  const staff = {};
  for (const role of ['admin_super', 'admin_support', 'admin_operations', 'admin_readonly']) staff[role] = await createAdmin(ctx.admin, role);
  return { boss: staff.admin_super, support: staff.admin_support, staff };
}

export const tests = [
  {
    name: 'switched off it writes nothing; on, a person who opens the app all day is one row, and failed tries are counted',
    async run(ctx) {
      const a = await person(ctx);
      const device = hash();
      await flip(ctx, 'trust_enabled', false);
      await note(ctx, 'sign_in', a, { device });
      await verify(ctx, a);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.trust_events')).n, 0);
      await flip(ctx, 'trust_enabled', true);
      for (let i = 0; i < 4; i += 1) await note(ctx, 'sign_in', a, { device, addr: '102.89.1.7' });
      const rows = (await ctx.admin.query('select kind, times, net, ip_hash from public.trust_events where user_id = $1 order by id', [a.userId])).rows;
      assert.deepEqual(rows.map((r) => [r.kind, r.times, r.net]), [['sign_up', 1, '102.89.1.0/24'], ['sign_in', 1, '102.89.1.0/24']], 'the first one is the sign-up');
      for (let i = 0; i < 3; i += 1) await note(ctx, 'failed_sign_in', null, { device: '', addr: '102.89.1.9' });
      assert.equal((await row(ctx, "select times from public.trust_events where kind = 'failed_sign_in'")).times, 3);
      await assert.rejects(rpc(ctx, a, "select public.trust_note('sign_in', null, '', '', '', '{}') as r"), /permission denied|service_role_only/);
      const seen = await row(ctx, "select string_agg(column_name, ',') as c from information_schema.columns where table_name = 'trust_events'");
      assert.doesNotMatch(seen.c, /canvas|font|audio|email|phone|account/);
    },
  },
  {
    name: 'many accounts on one device: three people are Medium, never Critical, and two are nothing',
    async run(ctx) {
      await fresh(ctx);
      const pair = await house(ctx, 2);
      const family = await house(ctx, 3);
      await run(ctx);
      assert.equal((await flags(ctx, 'device_accounts', pair.people[0])).length, 0);
      const [f] = await flags(ctx, 'device_accounts', family.people[0]);
      assert.deepEqual([f.severity, f.action, f.acted], ['medium', 'hold_rewards', false]);
      assert.equal((await ctx.admin.query("select 1 from public.trust_flags where severity = 'critical'")).rows.length, 0, 'a shared family phone is never Critical');
      // The same day again is the same flag.
      await note(ctx, 'sign_in', family.people[0], { device: family.device });
      await run(ctx);
      assert.equal((await flags(ctx, 'device_accounts', family.people[0])).length, 1);
    },
  },
  {
    name: 'a device marked safe is skipped until its end date, and a dismissed group does not come back',
    async run(ctx) {
      await fresh(ctx);
      const { device, people } = await house(ctx, 3);
      await run(ctx);
      const [f] = await flags(ctx, 'device_accounts');
      await assert.rejects(decide(ctx, ctx.support, f.id, 'safe', 'ok'), /note_required/);
      await decide(ctx, ctx.support, f.id, 'safe', 'A family phone, checked by call');
      await note(ctx, 'sign_in', people[0], { device, addr: '102.89.77.1' });
      await run(ctx);
      assert.equal((await flags(ctx, 'device_accounts')).filter((x) => x.status === 'open').length, 0);
      const settings = await rpc(ctx, ctx.support, 'select public.admin_trust_settings() as r');
      assert.equal(settings.safe[0].reason, 'A family phone, checked by call');
      await ctx.admin.query("update public.trust_safe set until = now() - interval '1 minute'");
      await ctx.admin.query("update public.trust_flags set decided_at = now() - interval '31 days'");
      await note(ctx, 'sign_in', people[0], { device, addr: '102.89.77.2' });
      await run(ctx);
      assert.equal((await flags(ctx, 'device_accounts')).filter((x) => x.status === 'open').length, 1, 'after the end date it is looked at again');
    },
  },
  {
    name: 'inviter and friend: one device is High, the same network and browser only Low, and another browser nothing',
    async run(ctx) {
      await fresh(ctx);
      await plugOn(ctx);
      try {
        const make = async (forFriend, forInviter) => {
          const a = await referrer(ctx);
          await older(ctx, a, 40);
          await note(ctx, 'sign_in', a, forInviter);
          const b = await person(ctx);
          assert.equal(await attach(ctx, b, a.code), 'applied');
          await note(ctx, 'sign_in', b, forFriend);
          return b;
        };
        const device = hash();
        const same = await make({ device }, { device });
        const near = await make({ addr: '102.89.200.5' }, { addr: '102.89.200.9' });
        const other = await make({ addr: '102.89.201.5', about: { browser: 'Safari' } }, { addr: '102.89.201.9' });
        await run(ctx);
        assert.equal((await flags(ctx, 'invite_device', same))[0].severity, 'high');
        assert.equal((await flags(ctx, 'invite_device', near)).length, 0);
        assert.deepEqual((await flags(ctx, 'invite_network', near)).map((f) => [f.severity, f.action]), [['low', 'flag']]);
        assert.equal((await flags(ctx, 'invite_network', other)).length, 0);
      } finally {
        await plugOff(ctx);
      }
    },
  },
  {
    name: 'bursts: three new accounts from one device in an hour, fifteen from one network; a network is only shown',
    async run(ctx) {
      await fresh(ctx);
      const { people } = await house(ctx, 3, { days: 0 });
      const two = await house(ctx, 2, { days: 0 });
      for (let i = 0; i < 14; i += 1) await note(ctx, 'sign_in', await person(ctx), { addr: `102.90.4.${i + 1}` });
      await run(ctx);
      assert.equal((await flags(ctx, 'signup_burst_device', people[0]))[0].severity, 'high');
      assert.equal((await flags(ctx, 'signup_burst_device', two.people[0])).length, 0);
      assert.equal((await flags(ctx, 'signup_burst_network')).length, 0, 'fourteen');
      await note(ctx, 'sign_in', await person(ctx), { addr: '102.90.4.99' });
      await flip(ctx, 'trust_enforce', true);
      await run(ctx);
      await flip(ctx, 'trust_enforce', false);
      const [f] = await flags(ctx, 'signup_burst_network');
      assert.deepEqual([f.action, f.acted, (await row(ctx, 'select count(*)::int as n from public.trust_holds where flag_id = $1', [f.id])).n], ['flag', false, 0]);
    },
  },
  {
    name: 'failed sign-ins: watching blocks nothing; enforcing blocks that one address for sign-in, for an hour',
    async run(ctx) {
      await fresh(ctx);
      const tries = (count, addr) => ctx.admin.query("insert into public.trust_events (kind, ip, ip_hash, net, times) values ('failed_sign_in', $1::inet, $2, public.trust_net($1::inet), $3)", [addr, `ip-${addr}`, count]);
      const blocked = (addr) => service(ctx, 'select public.trust_ip_blocked($1) as r', [`ip-${addr}`]);
      await tries(39, '102.89.30.1');
      await tries(40, '102.89.30.2');
      await run(ctx);
      assert.equal((await flags(ctx, 'failed_sign_ins')).length, 1);
      assert.equal(await blocked('102.89.30.2'), false, 'watching only');
      await flip(ctx, 'trust_enforce', true);
      await run(ctx);
      assert.deepEqual([await blocked('102.89.30.2'), await blocked('102.89.30.1')], [true, false], 'the neighbour on the same network is not blocked');
      await ctx.admin.query("update public.trust_blocks set until = now() - interval '1 minute'");
      assert.equal(await blocked('102.89.30.2'), false);
      await flip(ctx, 'trust_enforce', false);
    },
  },
  {
    name: 'a new account on a closed account’s device: High with the device alone, Critical with a second strong signal; it suspends only with its own switch',
    async run(ctx) {
      await fresh(ctx);
      await flip(ctx, 'account_enforcement', true);
      await flip(ctx, 'trust_enforce', true);
      try {
        const device = hash();
        const gone = await person(ctx);
        await older(ctx, gone, 90);
        await note(ctx, 'sign_in', gone, { device });
        await rpc(ctx, ctx.boss, "select public.admin_account_action($1, 'ban', 'spam', '', null, '{}', '') as r", [gone.userId]);
        await ctx.admin.query("update public.account_states set set_at = now() - interval '2 days'");
        const before = await person(ctx);
        await older(ctx, before, 50);
        await note(ctx, 'sign_in', before, { device });
        const back = await person(ctx);
        await note(ctx, 'sign_in', back, { device });
        await run(ctx);
        assert.equal((await flags(ctx, 'ban_evasion', before)).length, 0, 'an account that is older than the ban is not a way around it');
        let [f] = await flags(ctx, 'ban_evasion', back);
        assert.deepEqual([f.severity, f.strong], ['high', 1]);
        assert.equal((await row(ctx, 'select public.account_state($1) as r', [back.userId])).r, 'active');
        const bank = hash();
        for (const who of [gone, back]) await service(ctx, 'select public.trust_bank_note($1, $2) as r', [who.userId, bank]);
        await note(ctx, 'sign_in', back, { device, addr: '102.89.90.1' });
        await run(ctx);
        [f] = await flags(ctx, 'ban_evasion', back);
        assert.deepEqual([f.severity, f.strong], ['critical', 2]);
        assert.equal((await row(ctx, 'select public.account_state($1) as r', [back.userId])).r, 'active', 'its switch is off');
        await flip(ctx, 'trust_auto_suspend', true);
        await ctx.admin.query('update public.trust_flags set acted = false');
        await note(ctx, 'sign_in', back, { device, addr: '102.89.90.2' });
        await run(ctx);
        assert.equal((await row(ctx, 'select public.account_state($1) as r', [back.userId])).r, 'suspended');
        assert.equal((await flags(ctx, 'ban_evasion', back))[0].status, 'open', 'staff still look at it');
        assert.equal((await row(ctx, 'select public.account_state($1) as r', [before.userId])).r, 'active', 'nobody else is touched');
      } finally {
        for (const k of ['account_enforcement', 'trust_enforce', 'trust_auto_suspend']) await flip(ctx, k, false);
      }
    },
  },
  {
    name: 'bank accounts: a change minutes after joining asks for the second step again, and one account on two people is flagged',
    async run(ctx) {
      await fresh(ctx);
      const quick = await person(ctx);
      const slow = await person(ctx);
      await older(ctx, slow, 20);
      for (const who of [quick, slow]) await note(ctx, 'bank_change', who);
      const [a, b, c] = [await person(ctx), await person(ctx), await person(ctx)];
      const bank = hash();
      for (const [who, h] of [[a, bank], [b, bank], [c, hash()]]) {
        await service(ctx, 'select public.trust_bank_note($1, $2) as r', [who.userId, h]);
        await note(ctx, 'sign_in', who);
      }
      const need = async () => (await row(ctx, "select public.second_step_state($1, gen_random_uuid(), 'aal1', false) as r", [quick.userId])).r;
      await run(ctx);
      assert.equal((await flags(ctx, 'fast_bank_change', quick)).length, 1);
      assert.equal((await flags(ctx, 'fast_bank_change', slow)).length, 0);
      assert.deepEqual([(await flags(ctx, 'shared_bank', a)).length, (await flags(ctx, 'shared_bank', c)).length], [1, 0]);
      assert.equal((await need()).ok, true, 'watching only');
      await flip(ctx, 'trust_enforce', true);
      await note(ctx, 'sign_in', quick);
      await run(ctx);
      assert.deepEqual(await need(), { ok: false, need: 'code' });
      await ctx.admin.query("insert into public.mfa_session_passes (session_id, user_id, method) values (gen_random_uuid(), $1, 'email')", [quick.userId]);
      assert.equal((await need()).ok, true, 'one good code ends it');
      await flip(ctx, 'trust_enforce', false);
    },
  },
  {
    name: 'speed and used numbers: over the limit only, and only the one feature for a day',
    async run(ctx) {
      await fresh(ctx);
      await flip(ctx, 'trust_enforce', true);
      const [busy, normal] = [await person(ctx), await person(ctx)];
      const ask = (who, count) => ctx.admin.query("insert into public.requests (buyer_user_id, category_slug, area_slug) select $1, 'repairs', 'lagos:lekki' from generate_series(1, $2)", [who.userId, count]);
      await ask(busy, 15);
      await ask(normal, 14);
      await run(ctx);
      await flip(ctx, 'trust_enforce', false);
      assert.deepEqual([(await flags(ctx, 'fast_requests', busy)).length, (await flags(ctx, 'fast_requests', normal)).length], [1, 0]);
      assert.deepEqual((await ctx.admin.query('select feature, until < now() + interval \'25 hours\' as short from public.account_restrictions where user_id = $1', [busy.userId])).rows, [{ feature: 'create_request', short: true }]);
      const [x, y, z] = [await person(ctx), await person(ctx), await person(ctx)];
      const number = await verify(ctx, x);
      const next = async (from, to) => {
        await ctx.admin.query('update public.verified_phones set released_at = now() where user_id = $1', [from.userId]);
        await ctx.admin.query("insert into public.verified_phones (user_id, phone_e164, method, verified_at) select $1, phone_e164, method, now() from public.verified_phones where user_id = $2 limit 1", [to.userId, from.userId]);
      };
      await next(x, y);
      await run(ctx);
      assert.equal((await flags(ctx, 'reused_phone')).length, 0, 'two people');
      await next(y, z);
      await ctx.admin.query("delete from public.app_settings where key = 'trust.last_run'");
      await run(ctx);
      const found = await flags(ctx, 'reused_phone', z);
      assert.equal(found.length >= 1, true);
      assert.doesNotMatch(JSON.stringify(found), new RegExp(number.slice(1)), 'the number is not in the flag');
    },
  },
  {
    name: 'Plug: watching changes nothing; enforcing makes the reward wait, and after the review it opens with the same amount',
    async run(ctx) {
      await fresh(ctx);
      await plugOn(ctx);
      try {
        const reward = async (enforce) => {
          await fresh(ctx);
          await flip(ctx, 'trust_enforce', enforce);
          const a = await person(ctx);
          const device = hash();
          for (const who of [a, await person(ctx), await person(ctx)]) { await older(ctx, who, 60); await note(ctx, 'sign_in', who, { device }); }
          await verify(ctx, a);
          await refresh(ctx, a);
          return a;
        };
        const free = await reward(false);
        assert.deepEqual(await brief(ctx, free), ['1 WHATSAPP_REQUEST VESTED']);
        const amount = await wallet(ctx, free);
        assert.equal((await flags(ctx, 'device_accounts', free)).length, 1, 'recorded all the same');
        const a = await reward(true);
        assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST PENDING_VEST']);
        assert.deepEqual([await held(ctx, a), await wallet(ctx, a)], [true, 0]);
        assert.equal((await rpc(ctx, a, "select public.my_plug_track('buyer') as r")).under_review, true);
        await refresh(ctx, a);
        assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST PENDING_VEST'], 'it stays, however often it is looked at');
        const [f] = await flags(ctx, 'device_accounts', a);
        await decide(ctx, ctx.support, f.id, 'dismiss');
        assert.deepEqual([await brief(ctx, a), await wallet(ctx, a), await held(ctx, a)], [['1 WHATSAPP_REQUEST VESTED'], amount, false]);
        // A second time by hand.
        const b = await reward(false);
        const [g] = await flags(ctx, 'device_accounts', b);
        await flip(ctx, 'trust_enforce', true);
        await decide(ctx, ctx.support, g.id, 'hold');
        assert.equal(await held(ctx, b), true);
        await decide(ctx, ctx.support, g.id, 'release');
        assert.equal(await held(ctx, b), false);
        assert.equal(await wallet(ctx, b), amount, 'what was already given stays');
      } finally {
        await flip(ctx, 'trust_enforce', false);
        await plugOff(ctx);
      }
    },
  },
  {
    name: 'Prize Draw: tickets are kept while a person is under review, the list waits three days for staff, and a release puts them back',
    async run(ctx) {
      await fresh(ctx);
      await plugOn(ctx);
      try {
        const id = await liveCampaign(ctx, ctx.boss, { entries_per_referrals: 1 });
        await setDraw(ctx, true);
        const a = await referrer(ctx);
        await agree(ctx, a, id);
        await clearedFriend(ctx, a.code);
        await card(ctx, a);
        const mine = await tickets(ctx, id, a);
        assert.equal(mine.length, 1);
        await flip(ctx, 'trust_enforce', true);
        await ctx.admin.query("insert into public.trust_holds (user_id, reason) values ($1, 'by hand')", [a.userId]);
        assert.equal((await card(ctx, a)).under_review, true);
        const list = async () => (await row(ctx, 'select public.prize_tickets($1) as r', [id])).r;
        assert.deepEqual(await list(), []);
        assert.deepEqual(await tickets(ctx, id, a), mine, 'the ticket itself stays');
        await toFreeze(ctx, id);
        assert.equal((await campaign(ctx, id)).frozen_at, null, 'the list waits for the review');
        await ctx.admin.query('update public.trust_holds set released_at = now() where user_id = $1', [a.userId]);
        assert.deepEqual(await list(), mine);
        await service(ctx, 'select public.prize_run() as r');
        assert.equal((await campaign(ctx, id)).entries_count, 1);
      } finally {
        await flip(ctx, 'trust_enforce', false);
        await clean(ctx);
        await setDraw(ctx, false);
        await plugOff(ctx);
      }
    },
  },
  {
    name: 'roles and masking: only a super admin reads an address and changes a rule; staff notices are grouped',
    async run(ctx) {
      await fresh(ctx);
      const { people } = await house(ctx, 3, { days: 0 });
      await run(ctx);
      const center = (who, args = 'null') => rpc(ctx, who, `select public.admin_trust_center(${args}) as r`);
      await assert.rejects(center(people[0]), /not_authorised/);
      const list = await center(ctx.staff.admin_readonly);
      assert.deepEqual([list.enforce, list.can_act, list.can_edit, list.counts.high, list.rows[0].severity], [false, false, false, 1, 'high']);
      assert.equal(list.rows[0].action, 'hold_rewards', 'says what it would have done');
      assert.equal((await center(ctx.staff.admin_readonly, "'medium'")).rows.every((r) => r.severity === 'medium'), true);
      const open = (who) => rpc(ctx, who, 'select public.admin_trust_flag($1) as r', [list.rows[0].id]);
      const masked = await open(ctx.support);
      assert.match(masked.timeline[0].ip, /^102\.89\.x\.x$/);
      assert.equal(masked.timeline[0].net, null);
      assert.match((await open(ctx.boss)).timeline[0].ip, /^102\.89\.\d+\.7$/);
      assert.equal(masked.people.length, 3);
      for (const role of ['admin_operations', 'admin_readonly']) await assert.rejects(decide(ctx, ctx.staff[role], list.rows[0].id, 'dismiss'), /not_authorised/);
      const save = (who, rule, action, severity = 'medium') => rpc(ctx, who, "select public.admin_save_trust_rule($1, 4, 60, $3, 40, $2, true, 'Fewer false ones') as r", [rule, action, severity]);
      await assert.rejects(save(ctx.support, 'device_accounts', 'flag'), /super_admin_required/);
      await assert.rejects(save(ctx.boss, 'signup_burst_network', 'hold_rewards'), /action_not_for_rule/, 'a network alone decides nothing');
      await assert.rejects(save(ctx.boss, 'device_accounts', 'suspend'), /action_not_for_rule/);
      await assert.rejects(save(ctx.boss, 'device_accounts', 'hold_rewards', 'critical'), /action_not_for_rule/);
      assert.equal((await save(ctx.boss, 'device_accounts', 'flag')).rules[0].threshold, 4);
      const mine = await rpc(ctx, ctx.support, 'select public.admin_trust_person($1) as r', [people[0].userId]);
      assert.deepEqual([mine.linked.length, mine.linked[0].device, mine.flags.length >= 1], [2, true, true]);
      assert.equal((await row(ctx, "select count(*)::int as n from public.admin_notifications where dedupe_key like 'trust:%'")).n, 1);
      await run(ctx);
      assert.equal((await row(ctx, "select count(*)::int as n from public.admin_notifications where dedupe_key like 'trust:%'")).n, 1);
      await decide(ctx, ctx.support, list.rows[0].id, 'dismiss');
      assert.equal((await row(ctx, "select payload ->> 'reason' as r from public.audit_log where action = 'trust_dismiss' and record_id = $1", [list.rows[0].id])).r, 'Looked at it by phone');
    },
  },
  {
    name: 'clean-up: the address goes after 30 days, the row after 12 months, and the hash stays in between',
    async run(ctx) {
      await fresh(ctx);
      const a = await person(ctx);
      await note(ctx, 'sign_in', a, { device: 'd1' });
      await ctx.admin.query("insert into public.trust_events (kind, user_id, device_hash, ip, ip_hash, net, day, at, last_at) select 'sign_in', $1, 'd' || d, '102.89.5.5', 'h', '102.89.5.0/24', current_date - d, now() - make_interval(days => d), now() - make_interval(days => d) from unnest(array[31, 400]) d", [a.userId]);
      await service(ctx, 'select public.trust_cleanup() as r');
      const rows = (await ctx.admin.query("select device_hash, ip is null as gone, ip_hash <> '' as hashed, net from public.trust_events where user_id = $1 order by id", [a.userId])).rows;
      assert.deepEqual(rows.map((r) => [r.device_hash, r.gone, r.hashed]), [['d1', false, true], ['d31', true, true]]);
      assert.equal(rows[1].net, '102.89.5.0/24');
      await assert.rejects(rpc(ctx, ctx.support, "select public.admin_save_usage_setting('trust_raw_days', 10, 'Shorter is better') as r"), /permission_denied/);
      assert.equal((await rpc(ctx, ctx.boss, "select public.admin_save_usage_setting('trust_raw_days', 10, 'Shorter is better') as r")).changed, true);
    },
  },
  {
    name: 'nobody reads the tables, and the rollback puts every changed function back',
    async run(ctx) {
      const a = await person(ctx);
      for (const t of ['trust_events', 'trust_flags', 'trust_holds', 'trust_rules', 'trust_banks', 'trust_safe']) {
        await assert.rejects(ctx.as({ role: 'authenticated', sub: a.userId }, (c) => c.query(`select * from public.${t}`)), /permission denied/, t);
      }
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000539_trust_signals${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      const sums = async () => (await ctx.admin.query("select p.oid::regprocedure::text as fn, md5(replace(p.prosrc, chr(13), '')) as sum from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('plug_reward_vest', 'prize_tickets', 'prize_freeze', 'my_prize', 'my_plug_track', 'second_step_state') order by 1")).rows;
      const now = await sums();
      await laterOff(ctx);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      const then = await sums();
      assert.equal(then.length, now.length);
      then.forEach((r, i) => assert.notEqual(r.sum, now[i].sum, r.fn));
      assert.equal((await row(ctx, "select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and proname like '%trust%' and proname <> 'aal2_trusted'")).n, 0);
      await ctx.admin.query(file('migrations', '.sql'));
      await laterOn(ctx);
      assert.deepEqual(await sums(), now);
    },
  },
];
