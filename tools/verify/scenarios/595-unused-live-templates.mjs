/** Scenario 595: templates that are live in Meta but not used by the code are listed for staff, and never sent (migration 506). */
import assert from 'node:assert/strict';
import { rpc, staff } from '../p44-fixtures.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Unused live templates: the nine are listed with category, text and sync time; the drafts stay drafts';

const NINE = ['vendor_lead_digest', 'plug_reward_earned', 'vendor_document_expiring', 'payout_sent', 'quote_accepted', 'vendor_needs_info', 'vendor_approved', 'account_verified', 'vendor_lead_reminder'].map((n) => `askalert_${n}`);
const SEVEN = ['chat_message', 'booking_update', 'booking_cancelled', 'refund_update', 'waiting_detail', 'staff_reply', 'request_update'].map((n) => `askalert_${n}`);
const DRAFTS = ['chat_media', 'plan_ending', 'plan_ended', 'security_notice', 'request_saved'].map((n) => `askalert_${n}`);

export const tests = [
  {
    name: 'The nine are in the list, with category and text, and the sync time once they have been read from Meta',
    async run(ctx) {
      const who = await staff(ctx, 'admin_super');
      await ctx.admin.query('begin');
      await ctx.admin.query("update public.whatsapp_live_templates set synced_at = '2026-12-29T10:00:00Z' where name = $1", [NINE[0]]);
      await ctx.admin.query('commit');
      const unknown = (await rpc(ctx, who, 'select public.admin_live_templates() as r')).unknown;
      for (const name of NINE) {
        const row = unknown.find((t) => t.name === name);
        assert.ok(row, name);
        assert.ok(row.category && row.body && 'synced_at' in row, name);
      }
      assert.equal(new Date(unknown.find((t) => t.name === NINE[0]).synced_at).toISOString(), '2026-12-29T10:00:00.000Z');
      await ctx.admin.query('update public.whatsapp_live_templates set synced_at = null where name = $1', [NINE[0]]);
    },
  },
  {
    name: 'Neither the nine nor the seven are in the registry, and the five drafts are not approved',
    async run({ admin }) {
      const names = (await admin.query('select name from public.whatsapp_templates where name = any($1)', [[...NINE, ...SEVEN]])).rows;
      assert.deepEqual(names, []);
      const drafts = (await admin.query("select name, status from public.whatsapp_templates where name = any($1) and language_code = 'en'", [DRAFTS])).rows;
      assert.deepEqual(drafts.map((r) => r.name).sort(), [...DRAFTS].sort());
      assert.equal(drafts.some((r) => r.status === 'approved'), false);
    },
  },
];
