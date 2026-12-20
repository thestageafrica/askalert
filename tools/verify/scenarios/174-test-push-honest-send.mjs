import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call } from '../p13x-fixtures.mjs';

export const title = 'Test push: refused when push is off or nobody is subscribed, limited to 1 per 30 seconds and 10 per hour, counts the caller\'s own devices only, and is not callable from the browser';

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const begin = async (as, user, mode = 'buyer') => (await svc(as, 'select public.notification_test_push_begin($1, $2) as r', [user, mode])).rows[0].r;
const newUser = async (admin) => {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p174.test`]);
  await admin.query("insert into public.profiles (id, display_name) values ($1, 'P174') on conflict (id) do nothing", [id]);
  return id;
};
const subscribe = (admin, user, n = 1) => Promise.all(Array.from({ length: n }, () => admin.query(
  `insert into public.push_subscriptions (user_id, endpoint, keys) values ($1, $2, '{"p256dh":"k","auth":"a"}'::jsonb)`,
  [user, `https://push.example.test/${randomUUID()}-padding`])));
const notices = async (admin, user) =>
  Number((await admin.query("select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'push_test'", [user])).rows[0].n);
const attempts = async (admin, user) =>
  Number((await admin.query('select count(*)::int as n from public.notification_test_pushes where user_id = $1', [user])).rows[0].n);

export const tests = [
  {
    name: 'push switched off: refused with push_off, even with a device subscribed; no notice and no attempt recorded',
    async run({ admin, as }) {
      const u = await newUser(admin);
      await subscribe(admin, u);
      await call(as, u, 'select public.set_notification_pref($1, $2, $3, $4)', ['buyer', 'push', null, false]);
      assert.deepEqual(await begin(as, u), { ok: false, reason: 'push_off' });
      assert.equal(await notices(admin, u), 0);
      assert.equal(await attempts(admin, u), 0);
      // The switch is per mode: vendor mode is still on.
      assert.equal((await begin(as, u, 'vendor')).ok, true);
    },
  },
  {
    name: 'no subscription: refused with no_subscription, and another person\'s device does not count',
    async run({ admin, as }) {
      const a = await newUser(admin);
      const b = await newUser(admin);
      await subscribe(admin, b, 2);
      assert.deepEqual(await begin(as, a), { ok: false, reason: 'no_subscription' });
      assert.equal(await notices(admin, a), 0);
      assert.equal(await attempts(admin, a), 0);
    },
  },
  {
    name: 'accepted: the notice is written, the count of the caller\'s own subscriptions is returned, and quiet hours do not matter',
    async run({ admin, as }) {
      const u = await newUser(admin);
      await subscribe(admin, u, 2);
      await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":0,"endHour":0}'::jsonb)
                         on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [u]);
      const r = await begin(as, u);
      assert.equal(r.ok, true);
      assert.equal(r.subscription_count, 2);
      const n = (await admin.query('select event_type, mode, user_id from public.notifications where id = $1', [r.notification_id])).rows[0];
      assert.deepEqual(n, { event_type: 'push_test', mode: 'buyer', user_id: u });
      assert.equal(await attempts(admin, u), 1);
    },
  },
  {
    name: 'one per 30 seconds: a second tap is refused with too_soon and a wait of 1 to 30 seconds, and writes nothing',
    async run({ admin, as }) {
      const u = await newUser(admin);
      await subscribe(admin, u);
      assert.equal((await begin(as, u)).ok, true);
      const again = await begin(as, u);
      assert.equal(again.ok, false);
      assert.equal(again.reason, 'too_soon');
      assert.ok(again.retry_after_seconds >= 1 && again.retry_after_seconds <= 30, String(again.retry_after_seconds));
      assert.equal(await notices(admin, u), 1);
      assert.equal(await attempts(admin, u), 1);
      // 31 seconds later it is allowed again.
      await admin.query("update public.notification_test_pushes set created_at = created_at - interval '31 seconds' where user_id = $1", [u]);
      assert.equal((await begin(as, u)).ok, true);
    },
  },
  {
    name: 'ten per hour: the eleventh is refused with hourly_limit and a wait; it clears as the oldest ages out',
    async run({ admin, as }) {
      const u = await newUser(admin);
      await subscribe(admin, u);
      for (let i = 0; i < 9; i += 1) {
        await admin.query("insert into public.notification_test_pushes (user_id, created_at) values ($1, timezone('utc', clock_timestamp()) - ($2 || ' minutes')::interval)", [u, 5 + i * 5]);
      }
      assert.equal((await begin(as, u)).ok, true); // the tenth
      await admin.query("update public.notification_test_pushes set created_at = created_at - interval '40 seconds' where user_id = $1 and created_at > timezone('utc', clock_timestamp()) - interval '40 seconds'", [u]);
      const eleventh = await begin(as, u);
      assert.equal(eleventh.ok, false);
      assert.equal(eleventh.reason, 'hourly_limit');
      assert.ok(eleventh.retry_after_seconds >= 1 && eleventh.retry_after_seconds <= 3600, String(eleventh.retry_after_seconds));
      assert.equal(await notices(admin, u), 1);
      // Another person is not affected.
      const other = await newUser(admin);
      await subscribe(admin, other);
      assert.equal((await begin(as, other)).ok, true);
      // The oldest attempt leaves the window.
      await admin.query("update public.notification_test_pushes set created_at = created_at - interval '2 hours' where id = (select id from public.notification_test_pushes where user_id = $1 order by created_at limit 1)", [u]);
      assert.equal((await begin(as, u)).ok, true);
    },
  },
  {
    name: 'the same device saved twice is one row; each different device is its own row',
    async run({ admin, as }) {
      const u = await newUser(admin);
      const endpoint = `https://push.example.test/${randomUUID()}-device`;
      for (let i = 0; i < 2; i += 1) {
        await call(as, u, 'select public.save_push_subscription($1, $2::jsonb, $3)', [endpoint, '{"p256dh":"k","auth":"a"}', 'Phone']);
      }
      const rows = (await admin.query('select count(*)::int as n from public.push_subscriptions where endpoint = $1', [endpoint])).rows[0].n;
      assert.equal(rows, 1);
      await call(as, u, 'select public.save_push_subscription($1, $2::jsonb, $3)', [`${endpoint}-laptop`, '{"p256dh":"k","auth":"a"}', 'Laptop']);
      assert.equal((await begin(as, u)).subscription_count, 2);
      await assert.rejects(() => admin.query(
        `insert into public.push_subscriptions (user_id, endpoint, keys) values ($1, $2, '{}'::jsonb)`, [u, endpoint]), /duplicate key|unique/);
    },
  },
  {
    name: 'the browser cannot call the begin function or the old test function; a signed-out caller cannot either',
    async run({ admin, as }) {
      const u = await newUser(admin);
      await assert.rejects(() => call(as, u, 'select public.notification_test_push_begin($1, $2)', [u, 'buyer']), /permission denied/);
      await assert.rejects(() => call(as, u, 'select public.notification_send_test($1)', ['buyer']), /permission denied/);
      await assert.rejects(() => as({ role: 'anon' }, (c) => c.query('select public.notification_test_push_begin($1, $2)', [u, 'buyer'])), /permission denied/);
      await assert.rejects(() => call(as, u, 'select count(*) from public.notification_test_pushes'), /permission denied/);
    },
  },
];
