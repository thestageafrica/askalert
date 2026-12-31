/** Scenario 563: the Plug Track tables, settings and switches. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { person, plugOff } from '../p45-fixtures.mjs';

export const title = 'Plug Track: tables, settings and switches';

const TABLES = ['plug_secrets', 'plug_invitee_identity_seen', 'plug_codes', 'plug_referrals', 'plug_track_progress', 'plug_rewards', 'plug_reward_events', 'plug_budget', 'plug_reviews', 'plug_card_marks', 'request_direct_vendors', 'legal_signoffs', 'prize_campaigns', 'prize_seeds', 'prize_consents', 'prize_entries', 'prize_entry_friends', 'prize_draws', 'prize_winners'];
const file = (name, down) => readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/20261211000${name}${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');

export const tests = [
  {
    name: 'both switches start off, and the settings load with their bounds from the settings screen',
    async run(ctx) {
      const s = (await ctx.admin.query("select key, enabled from public.feature_switches where key like 'plug%' order by key")).rows;
      assert.deepEqual(s, [{ key: 'plug_enabled', enabled: false }, { key: 'plug_referral_code_field', enabled: false }]);
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const shown = (await rpc(ctx, boss, 'select public.admin_get_usage_settings() as r')).settings.filter((x) => x.group === 'plug');
      assert.equal(shown.length, 26);
      assert.ok(shown.every((x) => x.label && x.value >= x.min && x.value <= x.max));
      assert.equal(shown.find((x) => x.key === 'plug_invitee_bonus').value, 0);
      assert.equal(shown.find((x) => x.key === 'plug_late_days').value, 7);
      await assert.rejects(rpc(ctx, boss, "select public.admin_save_usage_setting('plug_vest_days', 0, 'Trying to skip the wait') as r"), /out_of_bounds/);
      assert.equal((await rpc(ctx, boss, "select public.admin_save_usage_setting('plug_vest_days', 8, 'A longer wait for the pilot') as r")).changed, true);
      await rpc(ctx, boss, "select public.admin_save_usage_setting('plug_vest_days', 7, 'Back to the first value') as r");
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      await assert.rejects(rpc(ctx, ops, "select public.admin_save_usage_setting('plug_vest_days', 8, 'Not a super admin here') as r"), /permission_denied/);
    },
  },
  {
    name: 'every table has row security and a policy, and no browser can read or write one',
    async run(ctx) {
      const who = await person(ctx);
      for (const t of TABLES) {
        const s = await row(ctx, "select relrowsecurity as rls, (select count(*)::int from pg_policies where schemaname = 'public' and tablename = $1) as n from pg_class where oid = ('public.' || $1)::regclass", [t]);
        assert.deepEqual([s.rls, s.n > 0], [true, true], t);
        for (const as of [{ role: 'anon' }, { role: 'authenticated', sub: who.userId }]) {
          await assert.rejects(ctx.as(as, (c) => c.query(`select * from public.${t}`)), /permission denied/, t);
          await assert.rejects(ctx.as(as, (c) => c.query(`delete from public.${t}`)), /permission denied/, t);
        }
        await assert.rejects(ctx.as({ role: 'service_role' }, (c) => c.query(`delete from public.${t}`)), /permission denied/, t);
      }
      await assert.rejects(ctx.as({ role: 'authenticated', sub: who.userId }, (c) => c.query("insert into public.plug_rewards (user_id, mode, step, kind, amount_minor, value_minor) values ($1, 'buyer', 2, 'CREDIT', 100, 100)", [who.userId])), /permission denied/);
      await assert.rejects(ctx.as({ role: 'service_role' }, (c) => c.query('select value from public.plug_secrets')), /permission denied/);
    },
  },
  {
    name: 'nobody signed out can run a Plug function, and the inner ones are closed to everyone',
    async run(ctx) {
      const open = (await ctx.admin.query("select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as person from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ 'plug'")).rows;
      assert.ok(open.length > 12);
      assert.deepEqual(open.filter((f) => f.anon).map((f) => f.proname), []);
      assert.deepEqual(open.filter((f) => f.person && !/^(my_plug|plug_(regenerate_code|set_track|share_name|seen_reward|hide_banner|invite_card)|admin_plug|admin_save_plug_share_text$)/.test(f.proname)).map((f) => f.proname), []);
    },
  },
  {
    name: 'constraints: one referrer for a person, nobody refers themselves, a step gives a reward once',
    async run(ctx) {
      await ctx.admin.query('begin');
      try {
        const [a, b, c] = [await person(ctx), await person(ctx), await person(ctx)];
        const code = (await ctx.admin.query("select (public.plug_code_make($1, 'buyer')).id", [a.userId])).rows[0].id;
        const add = (from, to) => ctx.admin.query("insert into public.plug_referrals (referrer_user_id, referrer_mode, invitee_user_id, code_id, source, status, joined_at) values ($1, 'buyer', $2, $3, 'TYPED', 'JOINED', now())", [from.userId, to.userId, code]);
        const refused = async (go, why) => { await ctx.admin.query('savepoint s'); await assert.rejects(go(), why); await ctx.admin.query('rollback to savepoint s'); };
        await add(a, b);
        await refused(() => add(c, b), /plug_referrals_invitee_user_id_key/);
        await refused(() => add(a, a), /check constraint/);
        const reward = () => ctx.admin.query("insert into public.plug_rewards (user_id, mode, step, kind, amount_minor, value_minor) values ($1, 'buyer', 2, 'CREDIT', 100, 100)", [a.userId]);
        await reward();
        await refused(reward, /plug_rewards_once/);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  {
    name: '481 to 484 come off and go on again, and the seen list is built from the numbers already verified',
    async run(ctx) {
      // 524 asks one vendor through the direct requests of 491, and 537 adds the share words with an area, so both step aside too.
      const later = readdirSync(new URL('../../../supabase/migrations/', import.meta.url)).filter((f) => /plug|prize|ask_one_vendor|537_test_fixes/.test(f) && f.slice(0, 14) > '20261211000484').sort().reverse();
      const who = await person(ctx, { verified: true });
      await ctx.admin.query('begin');
      try {
        for (const f of later) await ctx.admin.query(file(f.slice(11, -4), true));
        const names = ['484_plug_rewards', '483_plug_referrals', '482_plug_codes', '481_plug_settings_and_seen'];
        for (const n of names) await ctx.admin.query(file(n, true));
        assert.equal((await row(ctx, "select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and proname ~ 'plug'")).n, 0);
        for (const n of names.reverse()) await ctx.admin.query(file(n, false));
        assert.equal((await row(ctx, 'select public.plug_identity_is_new($1) as r', [who.userId])).r, true);
        const missed = await row(ctx, "select count(*)::int as n, (select count(*)::int from public.verified_phones) as all from public.verified_phones p where not exists (select 1 from public.plug_invitee_identity_seen s where s.identity_hash = public.plug_hash('seen', p.phone_e164))");
        assert.ok(missed.all > 0);
        assert.equal(missed.n, 0, 'every verified number is on the list');
      } finally {
        await ctx.admin.query('rollback');
      }
      await plugOff(ctx);
    },
  },
];
