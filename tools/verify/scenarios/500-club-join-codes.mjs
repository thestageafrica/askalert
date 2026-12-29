import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as club from '../p38-fixtures.mjs';
import * as j from '../p39-club-join.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club: joining by a one-time WhatsApp code';

export const tests = [
  {
    name: 'a code is stored hashed, works once, and joins only its own side and account',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const me = await club.vendor(ctx);
      await assert.rejects(() => club.one(ctx, me, "select public.club_join('import') as r", []), /join_by_code/);
      await assert.rejects(() => j.start(ctx, me, 'import', { consent: '' }), /consent_required/);
      const { code } = await j.start(ctx, me, 'export');
      assert.match(code, /^IC-[A-Z2-9]{8}$/);
      const row = (await ctx.admin.query('select * from public.club_join_codes where user_id = $1', [me.userId])).rows[0];
      assert.ok(!JSON.stringify(row).includes(code.slice(3)));
      assert.ok(Math.abs((row.expires_at - row.created_at) / 60000 - 15) < 0.1);
      const phone = j.phone();
      assert.deepEqual(await j.send(ctx, phone, code), { outcome: 'joined', side: 'export', link: false });
      assert.equal((await j.send(ctx, phone, code)).outcome, 'not_found', 'a second use');
      const at = async (side) => (await club.one(ctx, me, 'select public.my_club($1) as r', [side])).joined;
      assert.deepEqual([await at('export'), await at('import')], [true, false]);
      const m = (await ctx.admin.query('select * from public.club_members where user_id = $1', [me.userId])).rows[0];
      assert.deepEqual([m.joined_via, m.consent_version, Boolean(m.consented_at)], ['whatsapp', 'club_group_v1', true]);
      const owner = await ctx.admin.query('select user_id from public.verified_phones where phone_e164 = $1 and released_at is null', [phone]);
      assert.deepEqual(owner.rows, [{ user_id: me.userId }]);
      await assert.rejects(async () => j.start(ctx, await club.buyer(ctx), 'export'), /not_a_vendor/);
    },
  },
  {
    name: 'an expired code and a replaced code get the same answer; a retried webhook joins once',
    async run(ctx) {
      const me = await club.buyer(ctx);
      const first = await j.start(ctx, me, 'import');
      const second = await j.start(ctx, me, 'import');
      const phone = j.phone();
      assert.equal((await j.send(ctx, phone, first.code)).outcome, 'not_found');
      await ctx.admin.query("update public.club_join_codes set expires_at = timezone('utc', now()) - interval '1 minute' where user_id = $1 and status = 'pending'", [me.userId]);
      assert.equal((await j.send(ctx, phone, second.code)).outcome, 'not_found');
      const third = await j.start(ctx, me, 'import');
      const wamid = `wamid.${randomUUID()}`;
      assert.equal((await j.send(ctx, phone, third.code, { wamid })).outcome, 'joined');
      assert.equal((await j.send(ctx, phone, third.code, { wamid })).outcome, 'already_processed');
      await assert.rejects(() => j.start(ctx, me, 'import'), /already_joined/);
    },
  },
  {
    name: 'another account’s number, and a second number for the same account, are refused and join nobody',
    async run(ctx) {
      const [a, b] = [await club.buyer(ctx), await club.buyer(ctx)];
      const [pa, pb] = [j.phone(), j.phone()];
      assert.equal((await j.send(ctx, pa, (await j.start(ctx, a, 'import')).code)).outcome, 'joined');
      const { code } = await j.start(ctx, b, 'import');
      assert.equal((await j.send(ctx, pa, code)).outcome, 'number_taken');
      assert.equal((await club.one(ctx, b, "select public.my_club('import') as r", [])).joined, false);
      assert.equal((await j.send(ctx, pb, code)).outcome, 'joined', 'the right number can still use it');
      await club.one(ctx, b, "select public.club_leave('import') as r", []);
      assert.equal((await j.send(ctx, j.phone(), (await j.start(ctx, b, 'import')).code)).outcome, 'other_number');
    },
  },
  {
    name: 'codes are limited per account and per device, by settings; wrong codes per number too',
    async run(ctx) {
      const me = await club.buyer(ctx);
      for (let i = 0; i < 5; i += 1) await j.start(ctx, me, 'import', { device: randomUUID() });
      await assert.rejects(() => j.start(ctx, me, 'import', { device: randomUUID() }), /rate_limited/);
      const device = randomUUID();
      await ctx.admin.query("update public.price_settings set value_minor = 2 where key = 'club_codes_device_hour'");
      for (let i = 0; i < 2; i += 1) await j.start(ctx, await club.buyer(ctx), 'import', { device });
      await assert.rejects(async () => j.start(ctx, await club.buyer(ctx), 'import', { device }), /rate_limited/);
      await ctx.admin.query("update public.price_settings set value_minor = 10 where key = 'club_codes_device_hour'");
      const phone = j.phone();
      for (let i = 0; i < 10; i += 1) assert.equal((await j.send(ctx, phone, 'IC-AAAAAAAA')).outcome, 'not_found');
      assert.equal((await j.send(ctx, phone, 'IC-AAAAAAAA')).outcome, 'rate_limited');
      await assert.rejects(() => club.call(ctx.as, me, "select public.club_join_from_whatsapp('+2348030000000', 'x', 'y')"), /permission denied/);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
