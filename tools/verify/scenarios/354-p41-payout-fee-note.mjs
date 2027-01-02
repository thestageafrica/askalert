import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, setSwitch } from '../p35-fixtures.mjs';
import { feeChangeText, handlingMapSchema } from '../../../apps/admin/src/lib/payout-handling.ts';
import { AUDIT_WORDS } from '../../../apps/admin/src/lib/audit-words.ts';
import { parseVendorFacts, renderVendorEventEmail } from '../../../supabase/functions/_shared/auth-email/vendor-events.ts';

export const title = 'A changed payout fee: fixed wording and amounts for the vendor, the reason for staff only';

const REASON = 'INTERNAL goodwill after the complaint';
const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const superAdmin = async (ctx) => ({ userId: (await createAdmin(ctx.admin, 'admin_super')).userId });

async function payByHand(ctx, sup, fee, message) {
  await ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
  await setSwitch(ctx, false);
  const x = await job(ctx);
  const sql = 'select public.admin_mark_payout_paid_manually($1, $2, $3, $4, $5, $6) as r';
  await one(ctx, sup, sql, [x.payoutId, 'company account', 'TRF-354', fee, fee === null ? null : REASON, message]);
  return x;
}

const notice = async (ctx, x) =>
  (await dbRow(ctx, "select * from public.notifications where dedupe_key = 'payout_paid:' || $1::text", [x.payoutId]));
const seenBy = async (ctx, x) => (await one(ctx, x.vendor, 'select public.vendor_list_earnings() as r', [])).find((r) => r.id === x.payoutId);

async function emailFor(ctx, n) {
  const out = await dbRow(ctx, 'select id from public.vendor_status_emails where notification_id = $1', [n.id]);
  assert.ok(out, 'the payout email is queued');
  const service = { role: 'service_role' };
  const facts = (await ctx.as(service, (c) => c.query('select public.vendor_event_email_facts($1) as f', [out.id]))).rows[0].f;
  return renderVendorEventEmail({ kind: 'payout', facts: parseVendorFacts(facts), eventType: n.event_type, title: n.title, body: n.body, path: n.url,
    logoUrl: 'https://askalert.com/logo.png' });
}

export const tests = [
  {
    name: 'the vendor gets the fixed wording and both amounts, never the reason; staff keep the reason',
    async run(ctx) {
      const sup = await superAdmin(ctx);
      const x = await payByHand(ctx, sup, 100, '  We waived part of it. Call me on 0803 123 4567  ');

      await assert.rejects(() => call(ctx.as, x.vendor, 'select fee_override_reason from public.payouts'), /permission denied/);
      const own = (await call(ctx.as, x.vendor,
        'select fee_override_minor, fee_table_minor, fee_vendor_message, payout_fee_minor from public.payouts where id = $1', [x.payoutId])).rows[0];
      assert.deepEqual([own.fee_override_minor, own.payout_fee_minor], [100, 100]);
      assert.ok(own.fee_table_minor > 100);

      const row = await seenBy(ctx, x);
      assert.deepEqual([row.fee_adjusted, row.fee_original_minor, row.payout_fee_minor], [true, own.fee_table_minor, 100]);
      assert.match(row.fee_message, /^We waived part of it\./);
      assert.doesNotMatch(row.fee_message, /0803|4567/);

      const n = await notice(ctx, x);
      assert.match(n.body, /Payout fee adjusted by AskAlert: original fee ₦[\d,.]+, fee charged ₦1(\.00)?\. You receive .*Message from AskAlert: We waived/);
      const email = await emailFor(ctx, n);
      for (const part of ['Payout fee adjusted by AskAlert', 'Original payout fee', 'Payout fee charged', 'We waived part of it']) {
        assert.ok(email.text.includes(part), part);
      }
      assert.doesNotMatch(JSON.stringify([row, n, email]), /INTERNAL|goodwill|0803/);

      const handling = handlingMapSchema.parse(await one(ctx, sup, 'select public.admin_payout_handling($1::uuid[]) as r', [[x.payoutId]]));
      assert.match(feeChangeText(handling[x.payoutId]), /Internal reason: INTERNAL goodwill after the complaint\. Vendor was told: We waived/);
      const log = await dbRow(ctx, "select actor, action, payload from public.audit_log where record_id = $1 and action = 'payout_fee_overridden'", [x.payoutId]);
      assert.ok(AUDIT_WORDS.has(log.action));
      assert.match(log.payload.reason, /^INTERNAL goodwill/);
    },
  },
  {
    name: 'no message by default; a fee changed to nothing still reads right; a long message is refused',
    async run(ctx) {
      const sup = await superAdmin(ctx);
      const x = await payByHand(ctx, sup, 0, '');
      const row = await seenBy(ctx, x);
      assert.deepEqual([row.fee_adjusted, row.fee_message, row.payout_fee_minor], [true, null, 0]);
      const n = await notice(ctx, x);
      assert.match(n.body, /adjusted by AskAlert: original fee .*, fee charged ₦0/);
      assert.doesNotMatch(n.body, /Message from AskAlert/);
      const email = await emailFor(ctx, n);
      assert.ok(email.text.includes('Original payout fee'));
      assert.ok(!email.text.includes('Message from AskAlert'));
      await assert.rejects(() => payByHand(ctx, sup, 100, 'm'.repeat(141)), /message_too_long/);
    },
  },
  {
    name: 'without a changed fee nothing is added, and a message is not kept',
    async run(ctx) {
      const sup = await superAdmin(ctx);
      const x = await payByHand(ctx, sup, null, 'should not be kept');
      const row = await seenBy(ctx, x);
      assert.equal(row.fee_adjusted, false);
      assert.equal(row.fee_message, undefined);
      const n = await notice(ctx, x);
      assert.doesNotMatch(n.body, /adjusted|should not be kept/);
      assert.equal((await dbRow(ctx, 'select fee_vendor_message as m from public.payouts where id = $1', [x.payoutId])).m, null);
    },
  },
  {
    name: 'the rollback of 292 runs and the migration applies again',
    async run(ctx) {
      const can = async () => (await dbRow(ctx, "select has_column_privilege('authenticated', 'public.payouts', 'fee_override_reason', 'select') as y", [])).y;
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('supabase/rollbacks/20261211000292_payout_fee_note.down.sql'));
        assert.equal(await can(), true);
        await ctx.admin.query(source('supabase/migrations/20261211000292_payout_fee_note.sql'));
        assert.equal(await can(), false);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  cleanup,
];
