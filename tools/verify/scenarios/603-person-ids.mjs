import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'User IDs and club membership IDs: random, unique, permanent, never used twice, and only for the person and staff';

const signedIn = (sub) => ({ role: 'authenticated', sub, aal: 'aal2' });
const AK = /^AK-[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}$/;
const IVY = /^IVY-[A-HJKMNP-Z2-9]{5}$/;
const all = async (ctx, q, v) => (await ctx.admin.query(q, v)).rows;
const one = async (ctx, q, v) => (await all(ctx, q, v))[0];
const rpc = async (ctx, who, q, v) => (await ctx.as(who, (c) => c.query(`select ${q} as r`, v))).rows[0].r;
const codeOf = async (ctx, id) => (await one(ctx, 'select user_code from public.profiles where id = $1', [id])).user_code;
const join = (ctx, id, side = 'import') => ctx.admin.query("insert into public.club_members (user_id, side) values ($1, $2) on conflict do nothing", [id, side]);
const source = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000516_person_ids${ext}`, import.meta.url), 'utf8');

export const setup = async ({ admin }) => {
  const staff = {};
  for (const role of ['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) staff[role] = signedIn((await createAdmin(admin, role)).userId);
  return { staff };
};

export const tests = [
  {
    name: '1,000 accounts created together: all have an ID of the right form, all different, in no order',
    async run(ctx) {
      const ids = Array.from({ length: 1000 }, () => randomUUID());
      await ctx.admin.query("insert into auth.users (id, email) select x, x || '@ids.test' from unnest($1::uuid[]) x", [ids]);
      await ctx.admin.query("insert into public.profiles (id, display_name) select x, 'Many' from unnest($1::uuid[]) x on conflict (id) do nothing", [ids]);
      const codes = (await all(ctx, 'select user_code from public.profiles where id = any($1) order by created_at, id', [ids])).map((r) => r.user_code);
      assert.equal(codes.length, 1000);
      assert.equal(new Set(codes).size, 1000);
      assert.ok(codes.every((c) => AK.test(c)));
      assert.ok(new Set(codes.map((c) => c.slice(3, 5))).size > 300, 'the first letters are spread out');
      const rising = codes.filter((c, i) => i && c > codes[i - 1]).length;
      assert.ok(rising > 400 && rising < 600, `rising ${rising}`);
    },
  },
  {
    name: 'one ID per person in both modes; nobody can change it, not even the server, and a made-up one is not taken',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      const code = await codeOf(ctx, id);
      await ctx.admin.query("insert into public.vendor_profiles (user_id, business_name, display_name) values ($1, 'One person', 'One person')", [id]);
      assert.equal((await rpc(ctx, signedIn(id), 'public.my_person_ids()')).user, code);
      const vendor = (await one(ctx, 'select id from public.vendor_profiles where user_id = $1', [id])).id;
      assert.deepEqual(await rpc(ctx, ctx.staff.admin_support, 'public.admin_record_people($1)', [[id, vendor]]), { [id]: { person: code }, [vendor]: { person: code } });
      for (const value of ["'AK-AAA-AAA'", 'null']) await assert.rejects(ctx.admin.query(`update public.profiles set user_code = ${value} where id = $1`, [id]), /person_code_is_permanent/);
      await assert.rejects(ctx.as(signedIn(id), (c) => c.query("update public.profiles set user_code = 'AK-AAA-AAA' where id = $1", [id])), /permission denied|person_code_is_permanent/);
      for (const q of ["update public.person_codes set code = 'AK-AAA-AAA' where user_id = $1", 'delete from public.person_codes where user_id = $1']) await assert.rejects(ctx.admin.query(q, [id]), /person_code_is_permanent/);
      await ctx.admin.query("update public.profiles set display_name = 'New name' where id = $1", [id]);
      assert.equal(await codeOf(ctx, id), code);
      const chosen = randomUUID();
      await ctx.admin.query('insert into auth.users (id, email) values ($1, $2)', [chosen, `${chosen}@ids.test`]);
      await ctx.admin.query('delete from public.profiles where id = $1', [chosen]);
      await ctx.admin.query("insert into public.profiles (id, display_name, user_code) values ($1, 'Chooser', 'AK-AAA-AAA')", [chosen]);
      assert.notEqual(await codeOf(ctx, chosen), 'AK-AAA-AAA');
    },
  },
  {
    name: 'a taken ID is tried again, and the ID of a deleted account is never given out again',
    async run(ctx) {
      const gone = await newBuyer(ctx.admin);
      const code = await codeOf(ctx, gone);
      await ctx.admin.query('delete from public.profiles where id = $1', [gone]);
      await ctx.admin.query('delete from auth.users where id = $1', [gone]);
      assert.equal((await one(ctx, 'select count(*)::int as n from public.person_codes where code = $1', [code])).n, 1);
      const next = await newBuyer(ctx.admin);
      await ctx.admin.query('begin');
      try {
        // The dice fall on the deleted person's letters first, then on free ones.
        await ctx.admin.query('create temp sequence dice');
        await ctx.admin.query(`create or replace function public.person_code_letters(p_count integer) returns text language plpgsql volatile as $f$
          declare n bigint := nextval('dice'); begin return case n when 1 then '${code.slice(3, 6)}' when 2 then '${code.slice(7)}' when 3 then 'ZZZ' else 'ZZ9' end; end $f$`);
        const id = randomUUID();
        await ctx.admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@ids.test`]);
        await ctx.admin.query("insert into public.profiles (id, display_name) values ($1, 'Later') on conflict (id) do nothing", [id]);
        assert.equal(await codeOf(ctx, id), 'AK-ZZZ-ZZ9');
      } finally {
        await ctx.admin.query('rollback');
      }
      assert.notEqual(await codeOf(ctx, next), code);
    },
  },
  {
    name: 'staff find a person with small letters, spaces, no dashes, and 0 for O or 1 for I and L; and by the old code',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      const code = await codeOf(ctx, id);
      await join(ctx, id);
      const club = (await rpc(ctx, signedIn(id), 'public.my_person_ids()')).club;
      assert.match(club, IVY);
      const old = (await one(ctx, 'select public_code from public.profiles where id = $1', [id])).public_code;
      const find = (text, who = ctx.staff.admin_support) => rpc(ctx, who, 'public.admin_find_by_id($1)', [text]);
      for (const text of [code, code.toLowerCase(), code.replaceAll('-', ''), ` ${code.replaceAll('-', ' ')} `, code.slice(3), club, club.toLowerCase().replace('-', ' '), club.replace('IVY', '1VY'), club.replace('IVY', 'LVY'), old])
        assert.deepEqual(await find(text), { kind: 'user', id }, text);
      // No ID has these letters, so somebody who reads 0 or 1 out has misread. The key still makes them the same as O, I and L.
      const keys = await one(ctx, "select public.person_code_key('ak-0o1 il') as a, public.person_code_key('AKOOIII') as b");
      assert.equal(keys.a, keys.b);
      assert.deepEqual((await ctx.as(ctx.staff.admin_support, (c) => c.query('select user_id from public.admin_list_users($1)', [code.toLowerCase()]))).rows, [{ user_id: id }]);
      assert.equal(await find('AK-ZZZ-ZZZ9'), null);
      assert.equal(await find('x'), null);
      assert.deepEqual(await find(code, ctx.staff.admin_finance), { kind: 'user', id });
    },
  },
  {
    name: 'joining the club gives one membership ID for both sides; leaving and coming back gives the same one',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      const mine = async () => (await rpc(ctx, signedIn(id), 'public.my_person_ids()')).club;
      assert.equal(await mine(), null);
      await join(ctx, id);
      const club = await mine();
      assert.match(club, IVY);
      await join(ctx, id, 'export');
      assert.equal(await mine(), club);
      await ctx.admin.query('delete from public.club_members where user_id = $1', [id]);
      assert.equal(await mine(), null);
      await join(ctx, id);
      assert.equal(await mine(), club);
      assert.equal((await one(ctx, "select count(*)::int as n from public.person_codes where user_id = $1 and kind = 'club'", [id])).n, 1);
    },
  },
  {
    name: 'signed-out visitors and other people cannot read an ID, a lookup or the table',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      const other = await newBuyer(ctx.admin);
      const code = await codeOf(ctx, id);
      const anon = { role: 'anon' };
      for (const q of ['public.my_person_ids()', "public.admin_find_by_id('AK')", 'public.admin_record_people(null)', "public.person_of_code('AK')", "public.give_person_code('user', gen_random_uuid())", "public.person_code_key('a')"]) await assert.rejects(rpc(ctx, anon, q), /permission denied/, q);
      await assert.rejects(ctx.as(anon, (c) => c.query('select user_code from public.profiles')), /permission denied/);
      for (const q of ['public.admin_find_by_id($1)', 'public.admin_record_people(array[$1]::uuid[])']) await assert.rejects(rpc(ctx, signedIn(other), q, [q.includes('uuid') ? id : code]), /permission_denied/);
      for (const q of ['public.person_of_code($1)', 'public.record_code($1::uuid)']) await assert.rejects(rpc(ctx, signedIn(other), q, [q.includes('uuid') ? id : code]), /permission denied|permission_denied/);
      assert.equal((await ctx.as(signedIn(other), (c) => c.query('select user_code from public.profiles where id = $1', [id]))).rows.length, 0);
      await assert.rejects(ctx.as(signedIn(other), (c) => c.query('select * from public.person_codes')), /permission denied/);
      // Whatever a visitor or a signed-in person may run does not name the column or the table, except their own ID.
      const open = await all(ctx, `select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
        and p.prosrc ~ 'user_code|person_codes|person_of_code|record_code\\(' and p.prosrc !~ 'has_admin_role|is_admin|club_staff' order by 1`);
      assert.deepEqual(open.map((r) => r.proname), ['my_person_ids']);
    },
  },
  {
    name: 'people who were here before the migration all get an ID, twice in a row the same way',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      await join(ctx, id);
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('rollbacks', '.down.sql'));
        await ctx.admin.query(source('migrations', '.sql'));
        const n = await one(ctx, "select count(*)::int as people, count(user_code)::int as coded, count(distinct user_code)::int as different from public.profiles");
        assert.deepEqual([n.coded, n.different], [n.people, n.people]);
        assert.equal((await one(ctx, "select count(*)::int as n from public.club_members m where not exists (select 1 from public.person_codes c where c.kind = 'club' and c.user_id = m.user_id)")).n, 0);
        const before = await codeOf(ctx, id);
        assert.equal((await one(ctx, "select public.give_person_code('user', $1) as r", [id])).r, before);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
