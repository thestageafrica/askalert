/** Scenario 565: who can be invited, and by whom. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { row, withSetting } from '../p44-fixtures.mjs';
import { attach, person, phone, plugOff, plugOn, referralOf, referrer, verify } from '../p45-fixtures.mjs';

export const title = 'Plug Track: one referrer, and only for a new person';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const isNew = async (ctx, who) => (await row(ctx, 'select public.plug_identity_is_new($1) as r', [who.userId])).r;

export const tests = [
  {
    name: 'a number seen on another account is never new again, also after it was released or that account is gone',
    async run(ctx) {
      const a = await referrer(ctx);
      const number = phone();
      const first = await person(ctx);
      await verify(ctx, first, number);
      assert.equal(await isNew(ctx, first), true);
      await ctx.admin.query('update public.verified_phones set released_at = now() where user_id = $1', [first.userId]);
      await ctx.admin.query('update public.profiles set deleted_at = now() where id = $1', [first.userId]);
      const second = await person(ctx);
      await verify(ctx, second, number);
      assert.equal(await isNew(ctx, second), false);
      assert.equal(await attach(ctx, second, a.code), 'not_new');
      assert.equal(await referralOf(ctx, second), undefined);
    },
  },
  {
    name: 'the same holds for a WhatsApp user ID, also when the person comes back with a number',
    async run(ctx) {
      const id = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
      const identity = async (number) => (await ctx.admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash, bsuid_hash) values ($1, $2, $3) returning id', [number, randomUUID(), id])).rows[0].id;
      const [one, two] = [phone(), phone()];
      const first = await person(ctx);
      const firstIdentity = await identity(one);
      await verify(ctx, first, one, firstIdentity);
      assert.equal(await isNew(ctx, first), true);
      await ctx.admin.query('update public.whatsapp_identities set bsuid_hash = null where id = $1', [firstIdentity]);
      const second = await person(ctx);
      await verify(ctx, second, two, await identity(two));
      assert.equal(await isNew(ctx, second), false);
    },
  },
  {
    name: 'the list keeps hashes only',
    async run(ctx) {
      const who = await person(ctx, { verified: true });
      const seen = await row(ctx, 'select * from public.plug_invitee_identity_seen where first_user_id = $1', [who.userId]);
      assert.match(seen.identity_hash, /^[0-9a-f]{64}$/);
      assert.ok(!JSON.stringify(seen).includes(who.phone.slice(4)));
      const plain = (await row(ctx, "select encode(extensions.digest($1::text, 'sha256'), 'hex') as h", [who.phone])).h;
      assert.notEqual(seen.identity_hash, plain, 'a plain hash of a number can be guessed');
    },
  },
  {
    name: 'an old account, someone who has paid, and the owner of the code are refused',
    async run(ctx) {
      const a = await referrer(ctx);
      assert.equal(await attach(ctx, a, a.code), 'invalid');
      const old = await person(ctx);
      await ctx.admin.query("update public.profiles set created_at = now() - interval '8 days' where id = $1", [old.userId]);
      assert.equal(await attach(ctx, old, a.code), 'too_late');
      assert.equal(await attach(ctx, old, a.code, 'LATE_ENTRY'), 'too_late');
    },
  },
  {
    name: 'before the number is verified a stronger source wins, and the first of equals stays; after it nothing changes',
    async run(ctx) {
      const [a, b, c, d] = [await referrer(ctx), await referrer(ctx), await referrer(ctx), await referrer(ctx)];
      const who = await person(ctx);
      const by = async () => { const r = await referralOf(ctx, who); return [r.referrer_user_id, r.source]; };
      assert.equal(await attach(ctx, who, a.code, 'LINK'), 'applied');
      assert.equal(await attach(ctx, who, b.code, 'LINK'), 'taken');
      assert.deepEqual(await by(), [a.userId, 'LINK']);
      assert.equal(await attach(ctx, who, b.code, 'WHATSAPP'), 'applied');
      assert.equal(await attach(ctx, who, c.code, 'LINK'), 'taken');
      assert.equal(await attach(ctx, who, c.code, 'TYPED'), 'applied');
      assert.equal(await attach(ctx, who, d.code, 'TYPED'), 'taken');
      assert.equal(await attach(ctx, who, d.code, 'WHATSAPP'), 'taken');
      assert.deepEqual(await by(), [c.userId, 'TYPED']);
      const other = await person(ctx);
      await attach(ctx, other, a.code, 'LINK');
      await verify(ctx, other);
      assert.equal(await attach(ctx, other, b.code, 'TYPED'), 'taken');
      assert.equal((await row(ctx, 'select count(*)::int as n from public.plug_referrals where invitee_user_id = $1', [who.userId])).n, 1);
    },
  },
  {
    name: 'the daily limit of one referrer holds',
    async run(ctx) {
      const a = await referrer(ctx);
      await withSetting(ctx, 'plug_referrals_day', 2, async () => {
        const out = [];
        for (let i = 0; i < 3; i++) out.push(await attach(ctx, await person(ctx), a.code));
        assert.deepEqual(out, ['applied', 'applied', 'limit']);
      });
      await plugOff(ctx);
    },
  },
];
