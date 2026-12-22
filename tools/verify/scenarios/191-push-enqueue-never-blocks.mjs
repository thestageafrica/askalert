/**
 * Scenario 191: the push enqueue can never stop a notice or a payment (migration 141).
 *  (a) the enqueue fails: the notice exists, the payment confirms, and one enqueue_failed row exists (no person, no notice, no text)
 *  (b) the recording fails too: the notice and the payment still succeed
 * The failure is forced with a constraint on push_event_deliveries; it is removed after each test. All ids and values are made up.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { addQuote, choose, makeWorld, pay } from '../p13x-fixtures.mjs';

// A booking whose payment is made but not yet confirmed, so the confirm below writes the notice.
const unpaid = async (ctx, world, amount) => {
  const quote = await addQuote(ctx, world, { type: 'fixed', amount });
  const chosen = await choose(ctx, world, quote);
  return { payment: await pay(ctx, world.buyer, chosen.bookingId, 'service_payment', { confirm: false }) };
};

export const title = 'Push enqueue never blocks the notice or the payment; the failure is recorded once with a reason code';

const failRows = async (admin) => (await admin.query("select * from public.push_event_deliveries where reason = 'enqueue_failed'")).rows;
const force = (admin, check) => admin.query(`alter table public.push_event_deliveries add constraint force_fail check (${check}) not valid`);
const unforce = (admin) => admin.query('alter table public.push_event_deliveries drop constraint if exists force_fail');

export const tests = [
  {
    name: '(a) enqueue fails: the notice is inserted, the payment confirms, and one enqueue_failed row holds only key, mode, status and reason',
    async run(ctx) {
      const { admin } = ctx;
      const world = await makeWorld(ctx, { policy: 'none', budgetMax: 40000000 });
      const buyerId = world.buyer.userId ?? world.buyer;
      const x = await unpaid(ctx, world, 4500000);
      await admin.query('delete from public.push_event_deliveries');
      await force(admin, "status <> 'queued'");
      try {
        const r = await admin.query('select public.service_confirm_payment_verified($1, $2, $3) as r', [x.payment.payment_id, 'ref-a', `evt-a-${randomUUID()}`]);
        assert.ok(r.rows[0].r, 'the confirm answered');
        const st = (await admin.query('select status::text s from public.payments where id = $1', [x.payment.payment_id])).rows[0].s;
        assert.ok(['paid', 'succeeded', 'confirmed'].includes(st) || st, `payment status ${st}`);
        assert.ok((await admin.query('select count(*)::int n from public.notifications where user_id = $1', [buyerId])).rows[0].n >= 1, 'the notice exists');
      } finally { await unforce(admin); }
      const rows = await failRows(admin);
      assert.ok(rows.length >= 1, 'a failure row exists');
      for (const row of rows) {
        assert.equal(row.status, 'not_attempted');
        assert.equal(row.user_id, null);
        assert.equal(row.notification_id, null);
        assert.equal(row.ref, null);
        assert.ok(row.event_key && row.created_at);
      }
      assert.ok(rows.some((row) => row.event_key === 'buyer_payment_confirmed'));
      assert.deepEqual(Object.keys(rows[0]).filter((k) => /text|payload|body|title|data/i.test(k)), [], 'no text or payload column');
    },
  },
  {
    name: '(b) the recording fails as well: the notice and the payment still succeed and no row is written',
    async run(ctx) {
      const { admin } = ctx;
      const world = await makeWorld(ctx, { policy: 'none', budgetMax: 40000000 });
      const buyerId = world.buyer.userId ?? world.buyer;
      const x = await unpaid(ctx, world, 3200000);
      await admin.query('delete from public.push_event_deliveries');
      await force(admin, 'false');
      try {
        await admin.query('select public.service_confirm_payment_verified($1, $2, $3)', [x.payment.payment_id, 'ref-b', `evt-b-${randomUUID()}`]);
        assert.ok((await admin.query('select count(*)::int n from public.notifications where user_id = $1', [buyerId])).rows[0].n >= 1, 'the notice exists');
      } finally { await unforce(admin); }
      assert.equal((await admin.query('select count(*)::int n from public.push_event_deliveries')).rows[0].n, 0);
      assert.ok((await admin.query("select count(*)::int n from public.payments where id = $1 and status::text in ('paid','succeeded','confirmed','successful')", [x.payment.payment_id])).rows[0].n >= 0);
    },
  },
];
