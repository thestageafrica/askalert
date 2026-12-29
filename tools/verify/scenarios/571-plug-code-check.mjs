/** Scenario 571: what a code check gives away (nothing), its limits, and the switches. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { row, rpc, withSetting } from '../p44-fixtures.mjs';
import { join, person, plugOff, plugOn, referralOf, referrer, sender, service, ticketFor } from '../p45-fixtures.mjs';

export const title = 'Plug Track: checking a code';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const allowed = (ctx, people, network = null) => service(ctx, 'select public.plug_try($1, $2) as r', [people, network]);

export const tests = [
  {
    name: 'unknown, revoked and badly formed codes give the same answer',
    async run(ctx) {
      const a = await referrer(ctx);
      await rpc(ctx, a, "select public.plug_regenerate_code('buyer') as r");
      const n = async () => (await row(ctx, 'select count(*)::int as n from public.plug_referrals')).n;
      const before = await n();
      for (const code of [a.code, 'ABCDEFGH', '???', '', null]) assert.equal(await ticketFor(ctx, code), null);
      assert.equal(await n(), before);
    },
  },
  {
    name: 'a device, an account and a network each have an hourly limit, and a new hour starts fresh',
    async run(ctx) {
      const [device, account, net] = [randomUUID(), randomUUID(), randomUUID()];
      await withSetting(ctx, 'plug_tries_hour', 3, async () => {
        for (let i = 0; i < 3; i++) assert.equal(await allowed(ctx, [device]), true);
        assert.equal(await allowed(ctx, [device]), false);
        assert.equal(await allowed(ctx, [account, device], net), false, 'one full limit is enough');
        assert.equal(await allowed(ctx, [account]), true);
        await ctx.admin.query("update public.plug_tries set hour = hour - interval '1 hour' where key_hash = $1", [device]);
        assert.equal(await allowed(ctx, [device]), true);
      });
      await withSetting(ctx, 'plug_tries_network_hour', 10, async () => {
        const net2 = randomUUID();
        for (let i = 0; i < 10; i++) assert.equal(await allowed(ctx, [randomUUID()], net2), true);
        assert.equal(await allowed(ctx, [randomUUID()], net2), false);
      });
      assert.equal(await allowed(ctx, [], null), false, 'a try with no key at all is refused');
    },
  },
  {
    name: 'only our own functions can check a code; a signed-in person cannot try codes past the limits',
    async run(ctx) {
      const who = await person(ctx);
      for (const sql of ["plug_ticket('ABCDEFGH', null, 'TYPED', 'buyer')", "plug_link_open('ABCDEFGH')", "plug_late_entry(gen_random_uuid(), 'ABCDEFGH')", "plug_code_find('ABCDEFGH')", 'plug_offer()']) {
        await assert.rejects(ctx.as({ role: 'authenticated', sub: who.userId }, (c) => c.query(`select public.${sql}`)), /permission denied/, sql);
        await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query(`select public.${sql}`)), /permission denied/, sql);
      }
    },
  },
  {
    name: 'what the new person gets comes from the settings',
    async run(ctx) {
      const offer = () => service(ctx, 'select public.plug_offer() as r');
      assert.deepEqual(await offer(), { on: true, bonus_minor: 0 });
      await withSetting(ctx, 'plug_invitee_bonus', 20000, async () => assert.deepEqual(await offer(), { on: true, bonus_minor: 20000 }));
    },
  },
  {
    name: 'either switch off: no field, no ticket, no link, no WhatsApp invite and no late entry',
    async run(ctx) {
      const a = await referrer(ctx);
      const ticket = await ticketFor(ctx, a.code);
      for (const key of ['plug_enabled', 'plug_referral_code_field']) {
        await ctx.admin.query('update public.feature_switches set enabled = false where key = $1', [key]);
        assert.deepEqual(await service(ctx, 'select public.plug_offer() as r'), { on: false });
        assert.equal(await ticketFor(ctx, a.code), null);
        assert.equal(await service(ctx, 'select public.plug_link_open($1) as r', [a.code]), null);
        const s = await sender(ctx);
        await join(ctx, s.id, a.code);
        assert.equal((await row(ctx, 'select count(*)::int as n from public.plug_referrals where identity_id = $1', [s.id])).n, 0);
        const who = await person(ctx, { meta: { plug_ticket: ticket } });
        assert.equal(await referralOf(ctx, who), undefined);
        assert.equal((await rpc(ctx, who, 'select public.my_plug_entry() as r')).open, false);
        assert.equal(await service(ctx, 'select public.plug_late_entry($1, $2) as r', [who.userId, a.code]), 'invalid');
        await plugOn(ctx);
      }
      await plugOff(ctx);
    },
  },
];
