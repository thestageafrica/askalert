import assert from 'node:assert/strict';
import { FILES, mediaChat, setting } from '../chat-media-fixtures.mjs';

export const title = 'A text counts as 1 message, a photo as 3, a voice note as 5, for the sender only; credit and the extra-message price apply';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = async (c) => {
  await setting(c, 'photo_weight', 3);
  await setting(c, 'extra_chat_message', 5);
  await c.close();
};

const say = (c, side) => c.one(c.user[side], "select public.conversation_send($1, 'Good morning', 'in_app', null) as r", [c.conversationId]);
const balance = async (c) => Number((await c.admin.query("select balance_minor as n from public.credit_wallets where user_id = $1 and mode = 'buyer'", [c.user.buyer.userId])).rows[0]?.n ?? 0);
/** Leaves this many messages in the buyer's allowance, and this much credit. */
async function left(c, messages, credit) {
  const { admin, user } = c;
  const limit = Number((await admin.query("select public.plan_limits_for_subscription(s) ->> 'relayedMessages' as n from public.subscriptions s where s.user_id = $1 and s.mode = 'buyer' and s.status = 'active'", [user.buyer.userId])).rows[0].n);
  await admin.query('delete from public.usage_events where user_id = $1', [user.buyer.userId]);
  await admin.query("insert into public.usage_events (user_id, mode, type, units, est_cost_minor) select $1, 'buyer', 'relay_message', 1, 0 from generate_series(1, $2)", [user.buyer.userId, limit - messages]);
  await admin.query("insert into public.credit_wallets (user_id, mode, balance_minor, currency) values ($1, 'buyer', $2, 'NGN') on conflict (user_id, mode) do update set balance_minor = excluded.balance_minor", [user.buyer.userId, credit]);
}

export const tests = [
  {
    name: 'text 1, photo 3, voice 5, and the person who receives pays nothing',
    async run(c) {
      const other = await c.used('vendor');
      const steps = [];
      let used = await c.used('buyer');
      const step = async (fn) => { await fn(); const now = await c.used('buyer'); steps.push(now - used); used = now; };
      await step(() => say(c, 'buyer'));
      await step(async () => assert.equal((await c.fromApp('buyer')).units, 3));
      await step(() => c.fromPhone('buyer', FILES.jpg()));
      await step(() => c.fromPhone('buyer', FILES.ogg(3), { mime: 'audio/ogg' }));
      assert.deepEqual(steps, [1, 3, 3, 5]);
      for (const row of await c.rows()) await c.check(row.id, { heard: 'hello' });
      assert.equal(await c.used('vendor'), other);
    },
  },
  {
    name: 'a changed weight applies to the next message, and the app shows the new cost before sending',
    async run(c) {
      const used = await c.used('buyer');
      await setting(c, 'photo_weight', 4);
      assert.equal((await c.one(c.user.buyer, "select public.my_chat_media_cost('buyer') as r", [])).units, 4);
      const { text } = await c.fromPhone('buyer', FILES.jpg());
      assert.match(text, /This uses 4 of your messages\./);
      assert.equal(await c.used('buyer'), used + 4);
      await setting(c, 'photo_weight', 3);
    },
  },
  {
    name: 'past the allowance credit pays only for the messages over it, at the price in the setting',
    async run(c) {
      await left(c, 1, 100000);
      assert.equal((await c.one(c.user.buyer, "select public.my_chat_media_cost('buyer') as r", [])).extra_cost_minor, 10);
      await c.fromPhone('buyer', FILES.jpg());
      assert.equal(await balance(c), 100000 - 2 * 5);
      await setting(c, 'extra_chat_message', 700);
      await c.fromPhone('buyer', FILES.ogg(3), { mime: 'audio/ogg' });
      assert.equal(await balance(c), 100000 - 10 - 5 * 700);
    },
  },
  {
    name: 'no allowance and too little credit: not stored, not charged, and the way to upgrade or add credit is shown',
    async run(c) {
      await left(c, 1, 1000);
      const rows = (await c.rows()).length;
      const downloads = c.downloads();
      const { row, text } = await c.fromPhone('buyer', FILES.jpg());
      assert.match(text, /uses 3 of your messages and you do not have enough left\. Upgrade or add credit: https:\/\/www\.askalert\.com\/app\/plan\//);
      assert.deepEqual([row, await balance(c), c.downloads()], [null, 1000, downloads]);
      await assert.rejects(() => c.fromApp('buyer'), /plan_limit_reached/);
      assert.equal((await c.rows()).length, rows);
      await say(c, 'buyer');
    },
  },
  {
    name: 'a free plan has its own photo allowance; past it every photo costs credit',
    async run(ctx) {
      const c = await mediaChat(ctx, { buyerPlan: 'plan_buyer_free' });
      try {
        await setting(c, 'free_photos_per_month', 1);
        await c.fromPhone('buyer', FILES.jpg());
        assert.match((await c.fromPhone('buyer', FILES.jpg())).text, /do not have enough left/);
        const cards = (await c.admin.query('select public.public_plan_catalog() as r')).rows[0].r;
        assert.match(JSON.stringify(cards), /"photosPerMonth":1[,}]/, 'the plans page shows the same number');
      } finally {
        await setting(c, 'free_photos_per_month', 5);
        await c.close();
      }
    },
  },
];
