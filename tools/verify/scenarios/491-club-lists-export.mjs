import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club order and member lists: filters, pages, and an export with no extra personal data';

const list = (ctx, who, kind, filter = {}, page = 1, all = false) => club.one(ctx, who, 'select public.admin_club_list($1, $2, $3, $4) as r', [kind, filter, page, all]);
const ORDER = ['batch_id', 'collected_at', 'id', 'option', 'ordered_at', 'paid_at', 'payment_id', 'product', 'status', 'total_minor', 'units'];

export const tests = [
  {
    name: 'an export holds only the listed columns, and its rows are the list’s rows',
    async run(ctx) {
      // Collecting makes a member only where joining needs no WhatsApp code.
      await club.flip(ctx, 'club_whatsapp_join', false);
      const { me, sup, batchId, order } = await club.delivered(ctx);
      const ops = await club.staff(ctx, 'admin_operations');
      const seen = await list(ctx, sup, 'orders', { batch: batchId });
      const out = await list(ctx, sup, 'orders', { batch: batchId }, 1, true);
      assert.deepEqual(out.rows, seen.rows);
      assert.ok(Object.keys(out.rows[0]).every((k) => ORDER.includes(k)), Object.keys(out.rows[0]).join());
      assert.ok(!JSON.stringify(out).includes(me.userId));
      const forOps = (await list(ctx, ops, 'orders', { batch: batchId }, 1, true)).rows[0];
      assert.deepEqual([forOps.id, 'total_minor' in forOps, 'payment_id' in forOps], [order.order_id, false, false]);
      const members = await list(ctx, ops, 'members', { level: 'ivy' }, 1, true);
      const row = members.rows.find((m) => m.user_id === me.userId);
      assert.deepEqual([Object.keys(row).sort(), row.orders, row.name], [['joined_at', 'level', 'member_code', 'name', 'orders', 'side', 'user_code', 'user_id'], 1, null]);
      const log = await ctx.admin.query("select payload from public.audit_log where action = 'club_exported' and actor = $1", [ops.userId]);
      assert.equal(log.rowCount, 2);
      await club.flip(ctx, 'club_whatsapp_join', true);
    },
  },
  {
    name: 'filters and pages',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const made = await club.openBatch(ctx, { target: 40 });
      for (let i = 0; i < 27; i += 1) {
        const who = await club.buyer(ctx);
        const placed = await club.checkout(ctx, who, made.batchId);
        if (i < 2) await club.pay(ctx, placed.payment_id);
      }
      const all = await list(ctx, sup, 'orders', { batch: made.batchId });
      assert.deepEqual([all.total, all.rows.length, (await list(ctx, sup, 'orders', { batch: made.batchId }, 2)).rows.length], [27, 25, 2]);
      assert.equal((await list(ctx, sup, 'orders', { batch: made.batchId, status: 'paid' })).total, 2);
      assert.equal((await list(ctx, sup, 'orders', { batch: made.batchId, to: '2020-01-01' })).total, 0);
      await assert.rejects(() => list(ctx, sup, 'ceilings'), /list_invalid/);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
