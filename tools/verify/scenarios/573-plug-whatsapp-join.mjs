/** Scenario 573: "JOIN <code>" from WhatsApp, for a number and for a WhatsApp user ID. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join, person, plugOff, plugOn, referralOf, referrer, sender, verify } from '../p45-fixtures.mjs';

export const title = 'Plug Track: an invite code sent on WhatsApp';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const waiting = async (ctx, id) => (await ctx.admin.query('select referrer_user_id, status, source from public.plug_referrals where identity_id = $1', [id])).rows;

export const tests = [
  {
    name: 'it waits beside the number, and counts when that number is linked to a new account',
    async run(ctx) {
      const [a, b] = [await referrer(ctx), await referrer(ctx)];
      const s = await sender(ctx);
      await join(ctx, s.id, a.code);
      await join(ctx, s.id, b.code);
      assert.deepEqual(await waiting(ctx, s.id), [{ referrer_user_id: a.userId, status: 'INVITED', source: 'WHATSAPP' }]);
      const who = await person(ctx);
      await verify(ctx, who, s.key, s.id);
      const r = await referralOf(ctx, who);
      assert.deepEqual([r.referrer_user_id, r.source, r.status, r.identity_id], [a.userId, 'WHATSAPP', 'JOINED', null]);
    },
  },
  {
    name: 'it works for someone known only by a WhatsApp user ID',
    async run(ctx) {
      const a = await referrer(ctx);
      const s = await sender(ctx, { bsuid: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '') });
      await join(ctx, s.id, a.code);
      const who = await person(ctx);
      await verify(ctx, who, s.key, s.id);
      assert.equal((await referralOf(ctx, who))?.source, 'WHATSAPP');
    },
  },
  {
    name: 'an unknown code, a sender with an account, and an old account leave nothing behind',
    async run(ctx) {
      const a = await referrer(ctx);
      const s = await sender(ctx);
      await join(ctx, s.id, 'ABCDEFGH');
      assert.deepEqual(await waiting(ctx, s.id), []);
      const old = await person(ctx);
      await ctx.admin.query("update public.profiles set created_at = now() - interval '30 days' where id = $1", [old.userId]);
      await join(ctx, s.id, a.code);
      await verify(ctx, old, s.key, s.id);
      assert.equal(await referralOf(ctx, old), undefined);
      assert.deepEqual(await waiting(ctx, s.id), []);
      await join(ctx, s.id, a.code);
      assert.deepEqual(await waiting(ctx, s.id), []);
    },
  },
  {
    name: 'an invite nobody used is removed after the cookie time',
    async run(ctx) {
      const a = await referrer(ctx);
      const s = await sender(ctx);
      await join(ctx, s.id, a.code);
      await ctx.admin.query("update public.plug_referrals set created_at = now() - interval '31 days' where identity_id = $1", [s.id]);
      await ctx.admin.query('select public.plug_run(1)');
      assert.deepEqual(await waiting(ctx, s.id), []);
      await plugOff(ctx);
    },
  },
];
