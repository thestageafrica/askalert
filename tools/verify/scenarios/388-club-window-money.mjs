import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club payment window: sandbox lock, the last places, refunds and the next batch';

const orders = async (ctx, batchId) => (await ctx.admin.query('select status, count(*)::int as n from public.club_orders where batch_id = $1 group by 1 order by 1', [batchId])).rows;

export const tests = [
  {
    name: 'no club invoice outside the sandbox or with payments switched off',
    async run(ctx) {
      const me = await club.buyer(ctx);
      const made = await club.openBatch(ctx, { target: 3 }, [me]);
      await ctx.admin.query("update public.payment_provider_settings set sandbox = false where id = 'default'");
      await assert.rejects(() => club.checkout(ctx, me, made.batchId), /payments_closed/);
      await ctx.admin.query("update public.payment_provider_settings set sandbox = true where id = 'default'");
      await club.flip(ctx, 'club_payments', false);
      await assert.rejects(() => club.checkout(ctx, me, made.batchId), /payments_closed/);
      await club.flip(ctx, 'club_payments', true);
      await assert.rejects(() => club.one(ctx, me, "select public.club_checkout($1, 1, 'old') as r", [made.batchId]), /terms_required/);
      const a = await club.checkout(ctx, me, made.batchId);
      const b = await club.checkout(ctx, me, made.batchId);
      assert.equal((await club.row(ctx, 'payments', a.payment_id)).status, 'cancelled');
      const p = await club.row(ctx, 'payments', b.payment_id);
      assert.deepEqual([p.purpose, p.amount_minor, p.meta.terms_version, p.breakdown_snapshot.total_minor], ['club_order', b.total_minor, 'preorder-v1', b.total_minor]);
    },
  },
  {
    name: 'forty pay for thirty places: thirty are locked, ten get an approved refund, and the next batch has them first',
    async run(ctx) {
      const made = await club.openBatch(ctx, { target: 30 });
      const paying = [];
      for (let i = 0; i < 40; i += 1) {
        const who = await club.buyer(ctx);
        if (i === 30) await ctx.admin.query("update public.club_orders set reserved_until = now() - interval '1 minute' where batch_id = $1", [made.batchId]);
        if (i >= 30) await ctx.admin.query("insert into public.club_interest (batch_id, user_id, units) values ($1, $2, 1)", [made.batchId, who.userId]);
        paying.push(await club.checkout(ctx, who, made.batchId));
      }
      for (const order of paying) await club.pay(ctx, order.payment_id);
      await ctx.admin.query('select public.club_confirm_payment($1)', [paying[0].payment_id]);
      assert.deepEqual(await orders(ctx, made.batchId), [{ status: 'paid', n: 30 }, { status: 'refund_due', n: 10 }]);
      assert.equal((await club.row(ctx, 'club_batches', made.batchId)).state, 'LOCKED');
      const next = (await ctx.admin.query("select id from public.club_batches where product_id = $1 and state = 'INTEREST'", [made.productId])).rows[0];
      const waiting = await ctx.admin.query('select count(*)::int as n from public.club_interest where batch_id = $1 and priority', [next.id]);
      assert.ok(waiting.rows[0].n >= 10);
      const refunds = await ctx.admin.query("select r.status, count(*)::int as n from public.refunds r join public.club_orders o on o.payment_id = r.payment_id where o.batch_id = $1 group by 1", [made.batchId]);
      assert.deepEqual(refunds.rows, [{ status: 'processing', n: 10 }]);
      const ledger = await ctx.admin.query("select sum(debit_minor)::bigint as d, sum(credit_minor)::bigint as c from public.ledger_entries where payment_id = $1", [paying[0].payment_id]);
      assert.equal(ledger.rows[0].d, ledger.rows[0].c);
      await assert.rejects(async () => club.checkout(ctx, await club.buyer(ctx), made.batchId), /window_closed/);
    },
  },
  {
    name: 'the refund goes through today’s queue, once, and cancelling a batch queues everyone',
    async run(ctx) {
      const me = await club.buyer(ctx);
      const made = await club.openBatch(ctx, { target: 5 }, [me]);
      const order = await club.checkout(ctx, me, made.batchId);
      await club.pay(ctx, order.payment_id);
      await club.one(ctx, made.sup, "select public.admin_move_club_batch($1, 'CANCELLED', 'supplier failed') as r", [made.batchId]);
      assert.equal((await club.row(ctx, 'club_batches', made.batchId)).state, 'REFUNDING');
      const queue = await club.one(ctx, made.sup, 'select public.admin_refund_queue() as r', []);
      assert.ok(JSON.stringify(queue).includes(order.payment_id));
      const refund = (await ctx.admin.query('select id, amount_minor from public.refunds where payment_id = $1', [order.payment_id])).rows;
      assert.deepEqual(refund.map((r) => r.amount_minor), [order.total_minor]);
      await ctx.admin.query('select public.service_complete_refund($1, $2)', [refund[0].id, 'scn-refund']);
      await ctx.admin.query('select public.service_complete_refund($1, $2)', [refund[0].id, 'scn-refund']);
      assert.equal((await club.row(ctx, 'club_orders', order.order_id)).status, 'refunded');
      assert.equal((await club.row(ctx, 'club_batches', made.batchId)).state, 'REFUNDED');
      const money = await club.one(ctx, await club.staff(ctx, 'admin_finance'), 'select public.admin_club_batch_money($1) as r', [made.batchId]);
      assert.deepEqual([money.money_in, money.refunded, money.balance, money.reconciled], [order.total_minor, order.total_minor, 0, true]);
    },
  },
  {
    name: 'a short window follows the chosen rule; supplier money only after the lock; evidence is complete and recorded',
    async run(ctx) {
      const me = await club.buyer(ctx);
      const made = await club.openBatch(ctx, { target: 4 }, [me]);
      const order = await club.checkout(ctx, me, made.batchId);
      await club.pay(ctx, order.payment_id);
      const close = (rule) => club.one(ctx, made.sup, "select public.admin_close_club_window($1, $2, 'window ended') as r", [made.batchId, rule]);
      await assert.rejects(() => close('reduce'), /window_still_open/);
      const spend = () => club.one(ctx, made.sup, "select public.admin_add_club_cost($1, 'supplier_payment', 100000, 'paid supplier') as r", [made.batchId]);
      await assert.rejects(spend, /batch_not_locked/);
      await ctx.admin.query("update public.club_batches set window_ends_at = now() - interval '1 minute' where id = $1", [made.batchId]);
      await close('extend');
      await ctx.admin.query("update public.club_batches set window_ends_at = now() - interval '1 minute' where id = $1", [made.batchId]);
      await assert.rejects(() => close('extend'), /rule_refused/);
      await close('reduce');
      assert.equal((await club.row(ctx, 'club_batches', made.batchId)).state, 'LOCKED');
      await spend();
      const finance = await club.staff(ctx, 'admin_finance');
      const evidence = await club.one(ctx, finance, 'select public.admin_club_order_evidence($1) as r', [order.order_id]);
      assert.equal(evidence.order.terms_version, 'preorder-v1');
      assert.ok(evidence.invoice.line_items.length && evidence.payment.receipt_number && evidence.events.length);
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.audit_log where actor = $1 and action = 'staff_read' and table_name = 'club_order'", [finance.userId])).rows[0].n, 1);
      // The purchase is on the payment page and in the Fees report, like any other.
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.processor_fees where payment_id = $1', [order.payment_id])).rows[0].n > 0, true);
      assert.match(JSON.stringify(await club.one(ctx, made.sup, 'select public.admin_payment_page($1) as r', [order.payment_id])), /club_order/);
      await club.one(ctx, finance, 'select public.admin_club_batch_money($1) as r', [made.batchId]);
      assert.ok((await ctx.admin.query("select count(*)::int as n from public.audit_log where actor = $1 and action = 'staff_read' and table_name = 'club_batch_money'", [finance.userId])).rows[0].n >= 1);
      await assert.rejects(async () => club.one(ctx, await club.staff(ctx, 'admin_support'), 'select public.admin_club_batch_money($1) as r', [made.batchId]), /permission_denied/);
      await club.flip(ctx, 'club_payments', false);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
