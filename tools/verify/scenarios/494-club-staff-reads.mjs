import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club: what the staff screens read';

export const tests = [
  {
    name: 'a shipment’s pictures come with their state, to the roles that see club pages only',
    async run(ctx) {
      await club.scannerOn(ctx);
      const made = await club.makeBatch(ctx);
      const pic = await club.picture(ctx, made.sup, 'batch', made.batchId);
      const sql = 'select public.admin_club_batch_images($1) as r';
      const seen = await club.one(ctx, made.sup, sql, [made.batchId]);
      assert.deepEqual([seen.length, seen[0].path], [1, pic.path]);
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) assert.equal((await club.one(ctx, await club.staff(ctx, role), sql, [made.batchId])).length, 1, role);
      assert.match((await club.refusedFor(ctx, await club.staff(ctx, 'admin_finance'), sql, [made.batchId])) ?? 'allowed', /permission_denied/);
      assert.match((await club.refusedFor(ctx, await club.buyer(ctx), sql, [made.batchId])) ?? 'allowed', /permission_denied/);
    },
  },
  {
    name: 'the overview gives the pickup text and reserve now in force',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const read = () => club.one(ctx, sup, "select public.admin_club_overview('import') as r", []);
      const before = await read();
      await club.one(ctx, sup, 'select public.admin_save_club_pickup($1, $2) as r', ['12 Test Road, 9 to 5', 15]);
      const now = await read();
      assert.deepEqual([now.pickup_info, Number(now.refund_reserve_pct)], ['12 Test Road, 9 to 5', 15]);
      await club.one(ctx, sup, 'select public.admin_save_club_pickup($1, $2) as r', [before.pickup_info, Number(before.refund_reserve_pct)]);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
