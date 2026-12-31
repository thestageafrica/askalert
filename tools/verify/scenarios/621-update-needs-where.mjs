/**
 * Scenario 621: the live database refuses an UPDATE or DELETE with no WHERE when the app makes the call (Supabase loads "safeupdate" for that
 * connection). This test database does not have it, so a function without one passes here and fails for people. This reads every function instead.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { placed, plugOn, referrer } from '../p45-fixtures.mjs';

export const title = 'Fixes of the 31 December test: every change names its rows, real WhatsApp links are taken, the invite names no city, one vendor is one vendor';
export const ownDatabase = true;

/** Statements in a function that change a table and name no rows. Comments and texts are taken out first, except a text that is run. */
export function withoutWhere(source) {
  const bare = source.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/'(?:[^']|'')*'/g, "''");
  const found = [];
  for (const statement of bare.split(';')) {
    for (const m of statement.matchAll(/\b(update\s+(?:only\s+)?[a-z_."]+(?:\s+(?:as\s+)?[a-z_]+)?\s+set|delete\s+from\s+[a-z_."]+)\b/gi)) {
      if (/on\s+conflict[\s\S]*do\s*$/i.test(statement.slice(0, m.index))) continue;
      const rest = statement.slice(m.index);
      let depth = 0;
      let named = false;
      for (const x of rest.matchAll(/\(|\)|\bwhere\b/gi)) {
        if (x[0] === '(') depth += 1;
        else if (x[0] === ')') depth -= 1;
        else if (depth === 0) named = true;
        if (depth < 0 || named) break;
      }
      if (!named) found.push(rest.replace(/\s+/g, ' ').slice(0, 90));
    }
  }
  return found;
}
/** Reached only from jobs that the database runs by itself, where the guard is not loaded. Say why before adding one. */
const JOBS_ONLY = new Set([]);
const WHY = 'The Channel was created today';
const save = (ctx, key, value) => rpc(ctx, ctx.boss, 'select public.admin_save_channel_setting($1, $2, $3) as r', [key, value, WHY]);
const setting = async (ctx, key) => (await ctx.admin.query('select * from public.channel_settings')).rows[0][key];

export const setup = async (ctx) => ({ boss: await createAdmin(ctx.admin, 'admin_super'), support: await createAdmin(ctx.admin, 'admin_support') });

export const tests = [
  {
    name: 'the reader finds a change with no WHERE, and is not fooled by a subquery, a comment or a text',
    async run() {
      assert.equal(withoutWhere('update public.a set x = 1;').length, 1);
      assert.equal(withoutWhere('update public.a set x = (select 1 from b where c);').length, 1);
      assert.equal(withoutWhere('delete from public.a; -- where').length, 1);
      assert.equal(withoutWhere("update public.a set x = 1 where id; insert into a values (1) on conflict (id) do update set x = 2; select 'delete from a';").length, 0);
    },
  },
  {
    name: 'no function changes a whole table without a WHERE',
    async run(ctx) {
      const { rows } = await ctx.admin.query("select p.oid::regprocedure::text as f, p.prosrc as s from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'");
      assert.ok(rows.length > 1000);
      const bad = rows.filter((r) => !JOBS_ONLY.has(r.f)).flatMap((r) => withoutWhere(r.s).map((s) => `${r.f}: ${s}`));
      assert.deepEqual(bad, []);
      const job = await row(ctx, "select prosrc as s from pg_proc where proname = 'schedule_runs_note'");
      assert.match(job.s, /, 0\)\) where true/, 'a statement that is run from a text has one too');
    },
  },
  {
    name: 'links as WhatsApp gives them are saved without the tail: a Channel link, a group invite, and a group invite with ?mode=',
    async run(ctx) {
      const channel = 'https://whatsapp.com/channel/0029VbA1b2C3d4E5f6G7h8I';
      const group = 'https://chat.whatsapp.com/KlMnOpQrStUvWxYz012345';
      for (const [key, given, kept] of [
        ['channel_link', channel, channel],
        ['channel_link', ` ${channel.replace('8I', '9J')}?utm_source=share#x\n`, channel.replace('8I', '9J')],
        ['channel_link', 'https://www.whatsapp.com/channel/0029VbA1b2C3d4E5f6G7h8I/', 'https://www.whatsapp.com/channel/0029VbA1b2C3d4E5f6G7h8I/'],
        ['community_link', group, group],
        ['community_link', `\u200B${group.replace('45', '46')}?mode=ems_copy_t\u00A0`, group.replace('45', '46')],
        ['community_link', `${group.replace('45', '47')}?mode=wwt`, group.replace('45', '47')],
      ]) {
        assert.deepEqual(await save(ctx, key, given), { ok: true, changed: true }, given);
        assert.equal(await setting(ctx, key), kept);
      }
      for (const bad of ['http://chat.whatsapp.com/abc', 'https://chat.whatsapp.com.evil.test/abc?mode=x', 'https://evil.test/?u=https://chat.whatsapp.com/abc', 'https://chat.whatsapp.com/?mode=x', 'https://evil.test/#https://chat.whatsapp.com/abc']) {
        await assert.rejects(save(ctx, 'community_link', bad), /community_link_invalid/, bad);
      }
    },
  },
  {
    name: 'the invite names no city; {area} goes in when an area is set and leaves no gap when it is not; only a super admin sets it, with a reason',
    async run(ctx) {
      const shown = async () => (await row(ctx, 'select public.plug_share_text() as t')).t;
      const area = (who, name, why = 'We open in a new city') => rpc(ctx, who, 'select public.admin_save_platform_area($1, $2) as r', [name, why]);
      const text = (t) => rpc(ctx, ctx.boss, 'select public.admin_save_plug_share_text($1, $2) as r', [t, 'A clearer invite']);
      assert.equal(await shown(), 'Join me on AskAlert to find trusted vendors and get quotes fast. Use my code {code} or this link: {link}');
      await text('Find vendors in {area} fast. My code {code}: {link}');
      assert.equal(await shown(), 'Find vendors fast. My code {code}: {link}');
      await assert.rejects(area(ctx.support, 'Accra'), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.admin_save_platform_area('Accra', 'We open in a new city')")), /permission denied/);
      await assert.rejects(area(ctx.boss, 'Accra', 'short'), /reason_required/);
      for (const bad of ['x', 'https://evil.test', 'Accra {code}', '12345']) await assert.rejects(area(ctx.boss, bad), /area_name_invalid/, bad);
      await area(ctx.boss, 'Accra');
      assert.equal(await shown(), 'Find vendors in Accra fast. My code {code}: {link}');
      assert.deepEqual(await rpc(ctx, ctx.support, 'select public.admin_plug_share_text() as r'), { text: 'Find vendors in {area} fast. My code {code}: {link}', area: 'Accra', shown: 'Find vendors in Accra fast. My code {code}: {link}' });
      const log = await row(ctx, "select payload from public.audit_log where action = 'platform_area_changed'");
      assert.deepEqual(log.payload, { old: '', new: 'Accra', reason: 'We open in a new city' });
      await area(ctx.boss, '');
      await ctx.admin.query("delete from public.app_settings where key in ('plug.share_text', 'platform.area_name')");
    },
  },
  {
    name: 'one vendor is "1 vendor", and nobody is told to widen a search they cannot widen',
    async run(ctx) {
      const { rows } = await ctx.admin.query("select public.count_words(n, 'vendor') as v, public.count_words(n, 'reply', 'replies') as r from generate_series(0, 2) n");
      assert.deepEqual(rows, [{ v: '0 vendors', r: '0 replies' }, { v: '1 vendor', r: '1 reply' }, { v: '2 vendors', r: '2 replies' }]);
      const { rows: said } = await ctx.admin.query("select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~* 'widen the (search|area)'");
      assert.deepEqual(said, []);
    },
  },
  {
    name: 'a reward can still be opened when the budget is short, and the note of when it ran short is written once',
    async run(ctx) {
      await plugOn(ctx);
      await ctx.admin.query("update public.plan_settings set value = 0 where key = 'plug_budget_minor'");
      const a = await referrer(ctx);
      await placed(ctx, a, 'ACTIVE');
      const before = (await row(ctx, 'select short_since from public.plug_budget'))?.short_since ?? null;
      await rpc(ctx, a, "select public.my_plug_track('buyer') as r");
      const after = (await row(ctx, 'select short_since from public.plug_budget'))?.short_since ?? null;
      if (before) assert.deepEqual(after, before);
    },
  },
  {
    name: 'down puts the old words back and keeps the WHERE; up again gives the same functions',
    async run({ admin }) {
      const read = async () => (await admin.query(`select p.oid::regprocedure::text as f, md5(replace(p.prosrc, chr(13), '')) as m from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('admin_save_channel_setting', 'plug_reward_open', 'plug_reward_take_back', 'schedule_runs_note', 'plug_share_text', 'admin_plug_share_text', 'plug_share_words', 'platform_area_name',
        'admin_save_platform_area', 'count_words', 'buyer_list_request_timeline_pre97', 'buyer_milestone_copy_base_pre132', 'request_run_nudge', 'desk_check_sla', 'admin_publish_plan', 'admin_save_price', 'health_part') order by 1`)).rows;
      const sql = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000537_test_fixes${end}`, import.meta.url), 'utf8');
      const before = await read();
      await admin.query(sql('rollbacks', '.down.sql'));
      assert.match((await admin.query('select public.plug_share_text() as t')).rows[0].t, /in Lekki/);
      assert.equal(withoutWhere((await admin.query("select prosrc as s from pg_proc where proname = 'admin_save_channel_setting'")).rows[0].s).length, 0);
      await admin.query(sql('migrations', '.sql'));
      assert.deepEqual(await read(), before);
    },
  },
];
