import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club sides: import in buyer mode, export in vendor mode, one account, the right wallet';

const fee = (ctx, sup, side, minor) => club.one(ctx, sup,
  "select public.admin_save_club_settings($1, 'A headline for members', 'A longer description for this side of the club.', $2, 'scenario fee') as r", [side, minor]);
const top = (ctx, who, mode, minor) => ctx.admin.query("select public.credit_ledger_apply($1, $2, 'grant', $3, 'scenario', $4)", [who.userId, mode, minor, `scn:${who.userId}:${mode}`]);
const balances = async (ctx, who) => Object.fromEntries((await ctx.admin.query('select mode, balance_minor from public.credit_wallets where user_id = $1', [who.userId])).rows.map((r) => [r.mode, r.balance_minor]));
const join = (ctx, who, side) => club.one(ctx, who, 'select public.club_join($1) as r', [side]);
const EXPORT = "select public.club_export_interest_save('exporter', array['fabric'], 'medium', 'Kano', null, 'I agree to be contacted') as r";

export const tests = [
  {
    name: 'a buyer without a vendor profile reaches nothing on the export side',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const b = await club.buyer(ctx);
      assert.deepEqual(await club.one(ctx, b, 'select public.my_club_access() as r', []), { import: true, export: false });
      for (const sql of ["select public.my_club('export')", "select public.club_join('export')", EXPORT]) {
        await assert.rejects(() => club.call(ctx.as, b, sql), /not_a_vendor/);
      }
    },
  },
  {
    name: 'each side charges its own wallet and shows in its own usage; the other wallet cannot pay',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      await club.flip(ctx, 'club_whatsapp_join', false);
      await fee(ctx, sup, 'import', 20000);
      await fee(ctx, sup, 'export', 30000);
      await club.flip(ctx, 'usage_history', true);
      // No welcome credit here, so each balance shows only what this test does.
      await club.one(ctx, sup, "select public.admin_save_price('welcome_credit', 0, 'scenario balances') as r", []);
      const both = await club.vendor(ctx);
      await club.one(ctx, sup, "select public.admin_save_price('welcome_credit', 100000, 'scenario balances') as r", []);
      await top(ctx, both, 'vendor', 100000);
      await assert.rejects(() => join(ctx, both, 'import'), /insufficient_credits/);
      await top(ctx, both, 'buyer', 50000);
      assert.equal((await join(ctx, both, 'import')).charged_minor, 20000);
      assert.equal((await join(ctx, both, 'import')).charged_minor, 0);
      assert.deepEqual(await balances(ctx, both), { buyer: 30000, vendor: 100000 });
      await join(ctx, both, 'export');
      assert.deepEqual(await balances(ctx, both), { buyer: 30000, vendor: 70000 });
      for (const [mode, amount] of [['buyer', -20000], ['vendor', -30000]]) {
        const history = await club.one(ctx, both, 'select public.get_usage_history($1) as r', [mode]);
        assert.deepEqual(history.rows.filter((r) => r.kind === 'credits_spent').map((r) => r.credits), [amount]);
      }
      // An import purchase cannot be made with the vendor mode’s invoice path, and no import answer carries export data.
      await assert.rejects(() => club.call(ctx.as, both, "select public.create_payment_invoice('club_order', '{}'::jsonb, 'vendor')"), /invalid_purpose/);
      await club.one(ctx, both, EXPORT, []);
      const imports = await club.one(ctx, both, "select public.my_club('import') as r", []);
      const exports = await club.one(ctx, both, "select public.my_club('export') as r", []);
      assert.deepEqual([imports.side, imports.interest, exports.side, exports.interest.length], ['import', [], 'export', 1]);
      await assert.rejects(() => club.call(ctx.as, both, "select public.my_club('both')"), /side_invalid/);
      await fee(ctx, sup, 'import', 0);
      await fee(ctx, sup, 'export', 0);
      await club.flip(ctx, 'usage_history', false);
      await club.flip(ctx, 'club_whatsapp_join', true);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
