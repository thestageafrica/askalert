import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club price comparison: hidden while its switch is off, and never without evidence';

const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
const claim = (ctx, who, id, price, by = 'Two shops in Computer Village', note = 'Prices read on their shelves', date = day(1)) =>
  club.one(ctx, who, 'select public.admin_save_club_price_claim($1, $2, $3, $4, $5) as r', [id, price, by, note, date]);

export const tests = [
  {
    name: 'off hides it everywhere; on shows the saving, what it was compared with and the date, never the note',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const made = await club.makeBatch(ctx);
      const me = await club.buyer(ctx);
      const total = (await club.row(ctx, 'club_batches', made.batchId)).price.unit_total_minor;
      const saving = async () => (await club.one(ctx, me, 'select public.club_item($1) as r', [made.batchId])).saving;
      await claim(ctx, made.sup, made.productId, total + 250000);
      assert.equal(await saving(), null);
      await club.flip(ctx, 'club_savings_claims', true);
      assert.deepEqual(await saving(), { saving_minor: 250000, compared_with: 'Two shops in Computer Village', checked_on: day(1) });
      const page = JSON.stringify([await club.one(ctx, me, 'select public.club_item($1) as r', [made.batchId]), await club.one(ctx, me, 'select public.club_list_open() as r', [])]);
      assert.doesNotMatch(page, /shelves/);
      await claim(ctx, made.sup, made.productId, total);
      assert.equal(await saving(), null);
      await claim(ctx, made.sup, made.productId, total + 100, undefined, undefined, day(61));
      assert.equal(await saving(), null);
    },
  },
  {
    name: 'no source, no note, no date or a date in the future is refused, and only a super admin sets one',
    async run(ctx) {
      const made = await club.makeBatch(ctx);
      for (const args of [[9000000, ''], [9000000, 'A shop', 'short'], [9000000, 'A shop', 'Read on the shelf', null], [9000000, 'A shop', 'Read on the shelf', day(-2)], [0]]) {
        await assert.rejects(() => claim(ctx, made.sup, made.productId, ...args), /evidence_required/, JSON.stringify(args));
      }
      await assert.rejects(async () => claim(ctx, await club.staff(ctx, 'admin_operations'), made.productId, 9000000), /permission_denied/);
      await assert.rejects(async () => club.one(ctx, await club.staff(ctx, 'admin_operations'), "select public.admin_set_feature_switch('club_savings_claims', true, 'scenario') as r"), /super_admin_required/);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
