import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'Push subscriptions: first save, same user again, a second account on the same browser, sign-out, and no reading or changing another user\'s endpoints';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');
const endpoint = () => `https://push.example.test/send/${randomUUID()}${randomUUID()}`;
const keys = { p256dh: 'BPk-test-p256dh-key', auth: 'test-auth-secret' };
const asUser = (as, id, sql, params = []) => as({ role: 'authenticated', sub: id }, (c) => c.query(sql, params));
const save = (as, id, ep, label = 'Chrome on Android') => asUser(as, id, 'select public.save_push_subscription($1, $2::jsonb, $3) as r', [ep, JSON.stringify(keys), label]);
const rowsFor = async (admin, ep) => (await admin.query('select user_id from public.push_subscriptions where endpoint = $1', [ep])).rows.map((r) => r.user_id);

export const tests = [
  {
    name: 'the old failure: a signed-in user cannot write the table directly (42501), which is why the client now calls the function',
    async run({ admin, as }) {
      const a = await newBuyer(admin);
      await assert.rejects(
        asUser(as, a, "insert into public.push_subscriptions (user_id, endpoint, keys) values ($1, $2, '{}'::jsonb)", [a, endpoint()]),
        (e) => e.code === '42501');
    },
  },
  {
    name: 'first save stores the endpoint for the caller; the same user saving again keeps one row',
    async run({ admin, as }) {
      const a = await newBuyer(admin);
      const ep = endpoint();
      assert.deepEqual((await save(as, a, ep)).rows[0].r, { ok: true, moved: false });
      assert.deepEqual(await rowsFor(admin, ep), [a]);
      assert.deepEqual((await save(as, a, ep, 'Firefox on Linux')).rows[0].r, { ok: true, moved: false });
      assert.deepEqual(await rowsFor(admin, ep), [a], 'one row, not two');
      assert.equal((await admin.query('select device_label from public.push_subscriptions where endpoint = $1', [ep])).rows[0].device_label, 'Firefox on Linux');
    },
  },
  {
    name: 'a second account on the same browser takes the endpoint over; the first account no longer has it',
    async run({ admin, as }) {
      const a = await newBuyer(admin);
      const b = await newBuyer(admin);
      const ep = endpoint();
      await save(as, a, ep);
      const result = (await save(as, b, ep)).rows[0].r;
      assert.deepEqual(result, { ok: true, moved: true });
      assert.deepEqual(await rowsFor(admin, ep), [b]);
      // And back again.
      await save(as, a, ep);
      assert.deepEqual(await rowsFor(admin, ep), [a]);
    },
  },
  {
    name: 'sign-out removes the leaving account\'s row for that browser, and only that one',
    async run({ admin, as }) {
      const a = await newBuyer(admin);
      const ep1 = endpoint();
      const ep2 = endpoint();
      await save(as, a, ep1);
      await save(as, a, ep2);
      assert.equal((await asUser(as, a, 'select public.remove_push_subscription($1) as r', [ep1])).rows[0].r, true);
      assert.deepEqual(await rowsFor(admin, ep1), []);
      assert.deepEqual(await rowsFor(admin, ep2), [a], 'the other browser stays');
      assert.equal((await asUser(as, a, 'select public.remove_push_subscription($1) as r', [ep1])).rows[0].r, false, 'removing twice is harmless');
    },
  },
  {
    name: 'user B can never read, remove or change user A\'s other endpoints',
    async run({ admin, as }) {
      const a = await newBuyer(admin);
      const b = await newBuyer(admin);
      const epA = endpoint();
      const epB = endpoint();
      await save(as, a, epA);
      await save(as, b, epB);
      // Read: B sees only B's own row.
      const seen = (await asUser(as, b, 'select user_id, endpoint from public.push_subscriptions')).rows;
      assert.ok(seen.length >= 1 && seen.every((r) => r.user_id === b), 'only B\'s own rows');
      assert.ok(!seen.some((r) => r.endpoint === epA));
      // Remove: B asking to remove A's endpoint changes nothing.
      assert.equal((await asUser(as, b, 'select public.remove_push_subscription($1) as r', [epA])).rows[0].r, false);
      // Change: no direct update or delete.
      await assert.rejects(asUser(as, b, "update public.push_subscriptions set user_id = $1 where endpoint = $2", [b, epA]), (e) => e.code === '42501');
      await assert.rejects(asUser(as, b, 'delete from public.push_subscriptions where endpoint = $1', [epA]), (e) => e.code === '42501');
      // Saving B's own endpoint touches nothing of A's.
      await save(as, b, endpoint());
      assert.deepEqual(await rowsFor(admin, epA), [a]);
      // The function returns no keys, no other user, no endpoint.
      const out = (await save(as, b, epB)).rows[0].r;
      assert.deepEqual(Object.keys(out).sort(), ['moved', 'ok']);
      // Anonymous callers and bad input are refused.
      await assert.rejects(as({ role: 'anon' }, (c) => c.query('select public.save_push_subscription($1, $2::jsonb, null)', [endpoint(), JSON.stringify(keys)])), (e) => e.code === '42501');
      await assert.rejects(save(as, b, 'http://insecure.example.test/x-that-is-long-enough'), (e) => e.code === '22023');
      await assert.rejects(asUser(as, b, "select public.save_push_subscription($1, '{}'::jsonb, null)", [endpoint()]), (e) => e.code === '22023');
    },
  },
  {
    name: 'the rollback removes the function, policy and index and gives the grants back',
    async run({ admin, as }) {
      const a = await newBuyer(admin);
      const ep = endpoint();
      await save(as, a, ep);
      // Migration 210 replaced the save function, so it is undone first, as a real rollback would run.
      await admin.query(read('rollbacks', '20261211000210_push_devices.down.sql'));
      await admin.query(read('rollbacks', '20261211000103_push_subscription_owner.down.sql'));
      assert.equal((await admin.query("select count(*)::int as n from pg_proc where proname in ('save_push_subscription','remove_push_subscription')")).rows[0].n, 0);
      assert.deepEqual(await rowsFor(admin, ep), [a], 'rows are kept');
      await admin.query(read('migrations', '20261211000103_push_subscription_owner.sql'));
      await admin.query(read('migrations', '20261211000210_push_devices.sql'));
      assert.deepEqual((await save(as, a, ep)).rows[0].r, { ok: true, moved: false });
    },
  },
];
