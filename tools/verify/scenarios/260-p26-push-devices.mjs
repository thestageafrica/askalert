import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const title = 'Push devices: one registration per browser, listed without endpoints, removable, stale ones purged';

const repo = join(import.meta.dirname, '..', '..', '..');
const KEYS = JSON.stringify({ p256dh: 'k', auth: 'a' });
const endpoint = () => `https://push.invalid/${randomUUID()}`;
const user = async (admin) => {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p26.test`]);
  return id;
};
const asUser = async (ctx, sub, sql, params) => (await ctx.as({ role: 'authenticated', sub }, (c) => c.query(sql, params))).rows[0]?.r;
const save = (ctx, sub, ep, deviceId, label = 'Chrome on Android', origin = 'www.askalert.com') =>
  asUser(ctx, sub, 'select public.save_push_subscription($1, $2::jsonb, $3, $4, $5) as r', [ep, KEYS, label, origin, deviceId]);
const endpoints = async (ctx, sub) =>
  (await ctx.admin.query('select endpoint from public.push_subscriptions where user_id = $1 order by endpoint', [sub])).rows.map((r) => r.endpoint);
const list = (ctx, sub, deviceId) => asUser(ctx, sub, 'select public.list_my_push_devices($1) as r', [deviceId]);

/** What send-push does: every saved subscription of the person gets the payload once. */
async function deliver(ctx, sub) {
  const { deliverToSubscriptions } = await import(pathToFileURL(join(repo, 'supabase/functions/send-push/deliver.ts')).href);
  const { rows } = await ctx.admin.query('select id, endpoint, keys, failed_count from public.push_subscriptions where user_id = $1', [sub]);
  const sent = [];
  const noop = async () => {};
  const result = await deliverToSubscriptions(rows, '{}', { send: async (s) => sent.push(s.endpoint), markSent: noop, removeGone: noop, markFailed: noop });
  return { sent: sent.sort(), result };
}

export const tests = [
  {
    name: 'a second registration from the same browser replaces the first; origin and label are stored',
    async run(ctx) {
      const me = await user(ctx.admin);
      const device = randomUUID();
      const [first, second] = [endpoint(), endpoint()];
      await save(ctx, me, first, device);
      await save(ctx, me, second, device, 'Chrome on Android', 'askalert.com');
      assert.deepEqual(await endpoints(ctx, me), [second]);
      const [row] = await list(ctx, me, device);
      assert.deepEqual([row.label, row.origin, row.this_device], ['Chrome on Android', 'askalert.com', true]);
    },
  },
  {
    name: 'two different devices each receive one push',
    async run(ctx) {
      const me = await user(ctx.admin);
      const [a, b, a2] = [endpoint(), endpoint(), endpoint()];
      const deviceA = randomUUID();
      await save(ctx, me, a, deviceA);
      await save(ctx, me, b, randomUUID(), 'Safari on iPhone');
      await save(ctx, me, a2, deviceA);
      const { sent, result } = await deliver(ctx, me);
      assert.deepEqual(sent, [a2, b].sort());
      assert.deepEqual(result.devices.map((d) => d.outcome), ['sent', 'sent']);
    },
  },
  {
    name: 'a label with a version or an address in it is not stored',
    async run(ctx) {
      const me = await user(ctx.admin);
      await save(ctx, me, endpoint(), randomUUID(), 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0', 'evil host/../x');
      const [row] = await list(ctx, me, null);
      assert.deepEqual([row.label, row.origin], [null, null]);
    },
  },
  {
    name: 'the devices list never exposes an endpoint or a key, and only your own devices are listed',
    async run(ctx) {
      const [me, other] = [await user(ctx.admin), await user(ctx.admin)];
      const ep = endpoint();
      await save(ctx, me, ep, randomUUID());
      await save(ctx, other, endpoint(), randomUUID());
      const rows = await list(ctx, me, null);
      assert.equal(rows.length, 1);
      assert.deepEqual(Object.keys(rows[0]).sort(), ['created_at', 'id', 'label', 'last_success_at', 'origin', 'this_device']);
      assert.doesNotMatch(JSON.stringify(rows), /push\.invalid|p256dh/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.list_my_push_devices(null)')), /permission denied/);
    },
  },
  {
    name: 'removing a device stops pushes to it; removing all others keeps this one; nobody removes another person’s',
    async run(ctx) {
      const [me, other] = [await user(ctx.admin), await user(ctx.admin)];
      const mine = randomUUID();
      const [a, b, c] = [endpoint(), endpoint(), endpoint()];
      await save(ctx, me, a, mine);
      await save(ctx, me, b, randomUUID());
      await save(ctx, me, c, randomUUID());
      const rows = await list(ctx, me, mine);
      const ids = (await ctx.admin.query('select id, endpoint from public.push_subscriptions where user_id = $1', [me])).rows;
      const idOf = (ep) => ids.find((r) => r.endpoint === ep).id;
      assert.equal(rows.length, 3);
      assert.equal((await asUser(ctx, other, 'select public.remove_my_push_device($1) as r', [idOf(b)])).removed, 0);
      assert.equal((await asUser(ctx, me, 'select public.remove_my_push_device($1) as r', [idOf(b)])).removed, 1);
      assert.deepEqual((await deliver(ctx, me)).sent, [a, c].sort());
      assert.equal((await asUser(ctx, me, 'select public.remove_my_other_push_devices($1) as r', [randomUUID()])).removed, 0, 'unknown current device');
      assert.equal((await asUser(ctx, me, 'select public.remove_my_other_push_devices($1) as r', [mine])).removed, 1);
      assert.deepEqual((await deliver(ctx, me)).sent, [a]);
    },
  },
  {
    name: 'a registration with no success for 60 days is purged by the server only',
    async run(ctx) {
      const me = await user(ctx.admin);
      const [fresh, idle, never, worked] = [endpoint(), endpoint(), endpoint(), endpoint()];
      for (const ep of [fresh, idle, never, worked]) await save(ctx, me, ep, randomUUID());
      await ctx.admin.query("update public.push_subscriptions set created_at = now() - interval '90 days' where endpoint = any($1)", [[idle, never, worked]]);
      await ctx.admin.query("update public.push_subscriptions set last_success_at = now() - interval '61 days' where endpoint = $1", [idle]);
      await ctx.admin.query("update public.push_subscriptions set last_success_at = now() - interval '2 days' where endpoint = $1", [worked]);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: me }, (c) => c.query('select public.purge_stale_push_subscriptions()')), /permission denied/);
      await ctx.as({ role: 'service_role' }, (c) => c.query('select public.purge_stale_push_subscriptions()'));
      assert.deepEqual(await endpoints(ctx, me), [fresh, worked].sort());
    },
  },
];
