/** Scenario 570: a typed code, a WhatsApp message and an opened link, and which one counts. */
import assert from 'node:assert/strict';
import { row, rpc } from '../p44-fixtures.mjs';
import { join, person, plugOff, plugOn, referralOf, referrer, sender, service, ticketFor, verify } from '../p45-fixtures.mjs';

export const title = 'Plug Track: which invite counts';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const by = async (ctx, who) => { const r = await referralOf(ctx, who); return r && [r.referrer_user_id, r.source]; };
const signUp = async (ctx, ticket) => person(ctx, { meta: { plug_ticket: ticket } });

export const tests = [
  {
    name: 'an email sign-up with a ticket has its referrer at once, with the side it signed up for',
    async run(ctx) {
      const a = await referrer(ctx);
      const typed = await signUp(ctx, await ticketFor(ctx, a.code, { mode: 'vendor' }));
      assert.deepEqual(await by(ctx, typed), [a.userId, 'TYPED']);
      assert.equal((await referralOf(ctx, typed)).mode_of_signup, 'vendor');
      const link = await signUp(ctx, await ticketFor(ctx, a.code, { source: 'LINK' }));
      assert.deepEqual(await by(ctx, link), [a.userId, 'LINK']);
    },
  },
  {
    name: 'a Google sign-up claims its ticket after coming back; a ticket works once and for a day',
    async run(ctx) {
      const a = await referrer(ctx);
      const ticket = await ticketFor(ctx, a.code);
      const [one, two] = [await person(ctx), await person(ctx)];
      const claim = (who, t) => rpc(ctx, who, 'select public.my_plug_claim($1) as r', [t]);
      assert.deepEqual(await claim(one, ticket), { ok: true });
      assert.deepEqual(await claim(two, ticket), { ok: true }, 'the answer gives nothing away');
      assert.deepEqual([await by(ctx, one), await by(ctx, two)], [[a.userId, 'TYPED'], undefined]);
      const old = await ticketFor(ctx, a.code);
      await ctx.admin.query("update public.plug_referrals set created_at = now() - interval '25 hours' where id = $1", [old]);
      await claim(two, old);
      assert.equal(await by(ctx, two), undefined);
    },
  },
  {
    name: 'a typed code beats a WhatsApp message, which beats an opened link, in any order, before the number is verified',
    async run(ctx) {
      const [link, wa, typed] = [await referrer(ctx), await referrer(ctx), await referrer(ctx)];
      const one = await signUp(ctx, await ticketFor(ctx, link.code, { source: 'LINK' }));
      const s1 = await sender(ctx);
      await join(ctx, s1.id, wa.code);
      await verify(ctx, one, s1.key, s1.id);
      assert.deepEqual(await by(ctx, one), [wa.userId, 'WHATSAPP']);
      const two = await signUp(ctx, await ticketFor(ctx, typed.code));
      const s2 = await sender(ctx);
      await join(ctx, s2.id, wa.code);
      await verify(ctx, two, s2.key, s2.id);
      assert.deepEqual(await by(ctx, two), [typed.userId, 'TYPED']);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.plug_referrals where identity_id = $1', [s2.id])).n, 0, 'the message that lost leaves nothing');
    },
  },
  {
    name: 'a bad, used or invented ticket never stops a sign-up',
    async run(ctx) {
      for (const t of ['not-a-ticket', '11111111-1111-4111-8111-111111111111', '']) {
        const who = await signUp(ctx, t);
        assert.ok((await row(ctx, 'select id from public.profiles where id = $1', [who.userId])).id);
        assert.equal(await by(ctx, who), undefined);
      }
    },
  },
  {
    name: 'an opened link keeps the first invite while its code works, and moves on when it does not',
    async run(ctx) {
      const [a, b] = [await referrer(ctx), await referrer(ctx)];
      const open = (code, id = null) => service(ctx, 'select public.plug_link_open($1, $2) as r', [code, id]);
      const first = await open(a.code);
      assert.equal(first.days, 30);
      assert.ok(!JSON.stringify(first).includes(a.code));
      assert.equal((await open(b.code, first.id)).id, first.id);
      assert.equal(await service(ctx, 'select public.plug_link_code($1) as r', [first.id]), a.code);
      await rpc(ctx, a, "select public.plug_regenerate_code('buyer') as r");
      assert.notEqual((await open(b.code, first.id)).id, first.id);
      assert.equal(await service(ctx, 'select public.plug_link_code($1) as r', [first.id]), null);
      assert.equal(await open(a.code), null);
      await plugOff(ctx);
    },
  },
];
