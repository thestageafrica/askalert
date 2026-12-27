// Scenario 432: two-factor is enforced by the database, not only by the screens.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { newBuyer } from '../p13x-fixtures.mjs';

const sql = (name, dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/${name}${ext}`, import.meta.url), 'utf8');

export const title = 'Two-factor: an enrolled account needs the second step';

const enrol = (ctx, user) => ctx.admin.query("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [user]);
const caller = (user, aal, sessionId = randomUUID()) => ({ role: 'authenticated', sub: user, aal, sessionId });
const check = (ctx, who) => ctx.as(who, (c) => c.query('select public.request_second_step()'));
const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;

export const tests = [
  {
    name: 'the request check refuses an enrolled account at aal1 and lets everyone else through',
    async run(ctx) {
      const plain = await newBuyer(ctx.admin);
      const enrolled = await newBuyer(ctx.admin);
      await enrol(ctx, enrolled);
      await check(ctx, { role: 'anon' });
      await check(ctx, caller(plain, 'aal1'));
      await check(ctx, caller(enrolled, 'aal2'));
      await assert.rejects(check(ctx, caller(enrolled, 'aal1')), /second_step_required/);
      const session = randomUUID();
      await ctx.admin.query('insert into public.mfa_session_passes (session_id, user_id) values ($1, $2)', [session, enrolled]);
      await check(ctx, caller(enrolled, 'aal1', session));
      await assert.rejects(check(ctx, caller(enrolled, 'aal1')), /second_step_required/, 'a pass is for one session');
      await assert.rejects(ctx.as(caller(enrolled, 'aal2'), (c) => c.query('select * from public.mfa_session_passes')), /permission denied/);
    },
  },
  {
    name: 'five wrong codes lock for a quarter of an hour; only the server may count',
    async run(ctx) {
      const key = randomUUID();
      const tries = [];
      for (let i = 0; i < 6; i += 1) tries.push(await service(ctx, 'select public.mfa_throttle_begin($1) r', [key]));
      assert.deepEqual(tries, [true, true, true, true, true, false]);
      await ctx.admin.query("update public.auth_throttle set locked_until = timezone('utc', now()) - interval '1 second' where key_hash = $1", [key]);
      assert.equal(await service(ctx, 'select public.mfa_throttle_begin($1) r', [key]), true);
      const user = await newBuyer(ctx.admin);
      await assert.rejects(ctx.as(caller(user, 'aal2'), (c) => c.query('select public.mfa_throttle_begin($1)', [key])), /permission denied/);
    },
  },
  {
    name: 'a recovery code works once, lets only that session through, and new codes void the old',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      await enrol(ctx, user);
      const session = randomUUID();
      const use = (hash) => service(ctx, 'select public.mfa_recovery_use($1, $2, $3) r', [user, hash, session]);
      await service(ctx, "select public.mfa_recovery_replace($1, 'salt', array['h1','h2']) r", [user]);
      assert.equal(await service(ctx, 'select public.mfa_recovery_salt($1) r', [user]), 'salt');
      await assert.rejects(check(ctx, caller(user, 'aal1', session)), /second_step_required/);
      assert.equal(await use('h1'), true);
      await check(ctx, caller(user, 'aal1', session));
      assert.equal(await use('h1'), false, 'once only');
      await service(ctx, "select public.mfa_recovery_replace($1, 'salt2', array['h3']) r", [user]);
      assert.equal(await use('h2'), false, 'the old set is gone');
      await service(ctx, 'select public.mfa_clear($1) r', [user]);
      await assert.rejects(check(ctx, caller(user, 'aal1', session)), /second_step_required/, 'passes go with the codes');
      await assert.rejects(ctx.as(caller(user, 'aal2'), (c) => c.query('select public.mfa_recovery_use($1, $2, null)', [user, 'h3'])), /permission denied/);
      await ctx.admin.query(sql('20261211000323_two_factor_recovery_codes', 'rollbacks', '.down.sql'));
      await ctx.admin.query(sql('20261211000323_two_factor_recovery_codes', 'migrations', '.sql'));
    },
  },
  {
    name: 'no linked chat, no WhatsApp notice; 322 rolls back and on again',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      assert.equal(await service(ctx, 'select public.account_two_factor_notice($1, true) r', [user]), false);
      await ctx.admin.query(sql('20261211000322_two_factor_gate', 'rollbacks', '.down.sql'));
      await ctx.admin.query(sql('20261211000322_two_factor_gate', 'migrations', '.sql'));
    },
  },
];
