import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { svc } from '../p24x-fixtures.mjs';
import { call } from '../p13x-fixtures.mjs';
import { makeChat } from '../p23x-fixtures.mjs';

export const title = 'Refund rules before paying: only the paying buyer and staff; the words follow the admin settings';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const BANNED = /escrow|\bhold\b|\bheld\b|protected|release|safekeeping|paystack|staged|in stages|commission/i;

async function setup(ctx) {
  const chat = await makeChat(ctx, { involvement: 'relay' });
  const buyerId = chat.buyer.userId ?? chat.buyer;
  const visitId = (
    await ctx.admin.query(
      `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
       values ($1, $2, $3, 'plumbing', 500000, '2027-01-05T09:00:00Z') returning id`,
      [chat.requestId, buyerId, chat.vendor.profileId],
    )
  ).rows[0].id;
  const payment = async (purpose, extra = {}) => {
    const id = randomUUID();
    await ctx.admin.query(
      `insert into public.payments (id, inspection_booking_id, buyer_user_id, vendor_profile_id, purpose, amount_minor, status, commission_minor, breakdown_snapshot)
       values ($1, $2, $3, $4, $5, 500000, 'pending', $6, $7)`,
      [id, visitId, buyerId, chat.vendor.profileId, purpose, extra.commission ?? 50000, JSON.stringify(extra.breakdown ?? {})],
    );
    return id;
  };
  return { ...chat, payment };
}
const rules = async (ctx, who, paymentId, quoteId = null) =>
  (await call(ctx.as, who, 'select public.get_refund_rules($1, $2) as r', [paymentId, quoteId])).rows[0].r;

export const tests = [
  {
    name: 'each purpose gets its own rules, with the VAT line of that invoice',
    async run(ctx) {
      const c = await setup(ctx);
      const vat = { vat_enabled: true, vat_pct: 7.5, vat_inclusive: true, vat_minor: 34884 };
      const fee = await rules(ctx, c.buyer, await c.payment('inspection_fee', { breakdown: vat }));
      assert.equal(fee.kind, 'inspection');
      assert.equal(fee.vat_note, 'VAT (7.5%, included in the total). A full refund includes it.');
      assert.match(fee.rules.join(' '), /3 days of the visit.*24 hours.*late cancellation charge.*counts toward the job price/);
      for (const purpose of ['service_payment', 'inspection_balance', 'change_order']) {
        const job = await rules(ctx, c.buyer, await c.payment(purpose));
        assert.equal(job.kind, 'job', purpose);
        assert.match(job.rules.join(' '), /48 hours to confirm/);
        assert.equal(job.vat_note, null);
      }
      for (const line of [...fee.rules, fee.vat_note]) assert.doesNotMatch(line, BANNED);
      const quoted = await rules(ctx, c.buyer, null, c.quote.quoteId);
      assert.equal(quoted.kind, 'job');
      assert.ok(quoted.rules.length >= 3);
    },
  },
  {
    name: 'the words change when an admin changes a setting',
    async run(ctx) {
      const c = await setup(ctx);
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const fee = await c.payment('inspection_fee');
      const job = await c.payment('service_payment');
      const update = (patch) => call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [JSON.stringify(patch), 'rules test']);
      await update({ cancel_free_hours: 48, no_job_price_days: 5, late_cancel_refund_pct: 50, job_auto_confirm_hours: 72 });
      try {
        assert.match((await rules(ctx, c.buyer, fee)).rules.join(' '), /5 days.*48 hours.*50% of what is left/);
        assert.match((await rules(ctx, c.buyer, job)).rules.join(' '), /72 hours/);
        await update({ late_cancel_refund_pct: 0 });
        assert.match((await rules(ctx, c.buyer, fee)).rules.join(' '), /the inspection fee is not returned\. If you decline/);
      } finally {
        await update({ cancel_free_hours: 24, no_job_price_days: 3, late_cancel_refund_pct: 100, job_auto_confirm_hours: 48 });
      }
    },
  },
  {
    name: 'another buyer, the vendor and a signed-out caller cannot read them; staff can; the old function stays closed',
    async run(ctx) {
      const c = await setup(ctx);
      const fee = await c.payment('inspection_fee');
      const other = await setup(ctx);
      for (const who of [other.buyer, c.vendor]) {
        await assert.rejects(() => rules(ctx, who, fee), /not_authorised/);
        await assert.rejects(() => rules(ctx, who, null, c.quote.quoteId), /not_authorised/);
      }
      await assert.rejects(() => rules(ctx, c.buyer, randomUUID()), /not_authorised/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (q) => q.query('select public.get_refund_rules($1)', [fee])), /permission denied/);
      const sup = await createAdmin(ctx.admin, 'admin_super');
      assert.equal((await rules(ctx, sup, fee)).kind, 'inspection');
      assert.equal((await svc(ctx.as, 'select public.get_refund_rules($1) as r', [fee])).rows[0].r.kind, 'inspection');
      await assert.rejects(() => call(ctx.as, c.buyer, 'select public.get_booking_refund_rules()'), /permission denied/);
    },
  },
  {
    name: 'the rollback removes the function and re-applies cleanly',
    async run({ admin }) {
      const exists = async () => (await admin.query("select to_regprocedure('public.get_refund_rules(uuid, uuid)') is not null as y")).rows[0].y;
      await admin.query(sqlFile('rollbacks', '20261211000246_refund_rules_before_paying.down.sql'));
      assert.equal(await exists(), false);
      await admin.query(sqlFile('migrations', '20261211000246_refund_rules_before_paying.sql'));
      assert.equal(await exists(), true);
    },
  },
];
