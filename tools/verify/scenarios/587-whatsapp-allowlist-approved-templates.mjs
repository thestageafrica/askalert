import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadJob, send } from '../p40-fixtures.mjs';
export const title = 'WhatsApp pilot list: an approved template outside 24 hours never goes to a number that is not on it';

const LISTED = '+2348012345678';
const link = 'https://www.askalert.com/x/';
/** One real payload shape for each kind of message, each with a template that is approved. */
const KINDS = {
  booking: ['booking-wa', 'askalert_booking_confirmed', { booking_ref: 'BK-1', service: 'AC', date: '20 Dec', location: 'Lekki' }],
  plan: ['plan-notice', 'askalert_plan_ending', { name: 'Ada', plan_name: 'Starter', end_date: '12 Jan', plan_url: link }],
  account: ['security', 'askalert_security_notice', { name: 'Ada', change: 'two-factor was turned off', reset_url: link }],
  'payout-account': ['vendor_alert', 'askalert_bank_changed', null],
  chat: ['relay:media-template', 'askalert_chat_media', { name: 'Ada', kind: 'photo', chat_url: link }],
  'staff reply': ['staff', 'askalert_staff_reply', { name: 'Ada' }],
  'account link reminder': ['account-reminder', 'askalert_request_saved', { request_ref: 'WA-1', claim_url: link }],
};

async function attempt(ctx, kind, phone, config) {
  const [prefix, name, values] = KINDS[kind];
  const payload = values
    ? { channel: 'whatsapp', kind: kind === 'chat' ? 'template' : 'text', body: 'Words', templateName: name, notificationEvent: 'e', templateValues: values, templateButtonValue: randomUUID() }
    : (await loadJob('whatsapp-outbound-bundle.js')).vendorAlertTemplatePayload({ alertId: randomUUID(), kind: 'bank_changed', values: { name: 'Ada', last4: '4821', until: '14 Dec' } });
  await ctx.admin.query('delete from public.whatsapp_outbox');
  await ctx.admin.query('delete from public.whatsapp_identities where phone_e164 = $1', [phone]);
  const id = (await ctx.admin.query(`insert into public.whatsapp_identities (phone_e164, phone_hash, opted_in_at, last_inbound_at)
    values ($1, $2, now(), now() - interval '30 hours') returning id`, [phone, randomUUID()])).rows[0].id;
  await ctx.admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, 'queued')", [id, `${prefix}:${randomUUID()}`, JSON.stringify(payload)]);
  const sent = await send(ctx, { replyMode: 'allowlist', allowlist: [LISTED], ...config });
  const row = (await ctx.admin.query('select status, error_code from public.whatsapp_outbox')).rows[0];
  return { sent, outcome: [row.status, row.error_code] };
}

export async function setup({ admin }) {
  // Not written yet, so it stands in here with the text of its draft.
  await admin.query(`insert into public.whatsapp_templates (name, category, body, variable_names, audience, status)
    values ('askalert_staff_reply', 'UTILITY', 'Hi {{name}}, the AskAlert team has replied.', '{name}', 'both', 'draft') on conflict do nothing`);
  await admin.query("update public.whatsapp_templates set status = 'approved' where name = any ($1)", [Object.values(KINDS).map(([, name]) => name)]);
  return {};
}

export const tests = [
  ...Object.keys(KINDS).map((kind) => ({
    name: `${kind}: refused for a number that is not on the list, sent as the template to one that is`,
    async run(ctx) {
      const other = await attempt(ctx, kind, '+2348099999999');
      assert.equal(other.sent.length, 0, 'WhatsApp was not called');
      assert.deepEqual(other.outcome, ['skipped', 'not_allowlisted']);
      const listed = await attempt(ctx, kind, LISTED);
      assert.deepEqual(listed.sent.map((m) => [m.type, m.template?.name]), [['template', KINDS[kind][1]]]);
      assert.deepEqual(listed.outcome, ['sent', null]);
    },
  })),
  {
    name: 'an empty list sends to nobody; the reminder template Meta moved to Marketing goes to nobody, listed or not',
    async run(ctx) {
      for (const kind of Object.keys(KINDS)) assert.equal((await attempt(ctx, kind, LISTED, { allowlist: [] })).sent.length, 0, kind);
      await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name = 'askalert_account_link_reminder'");
      KINDS.old = ['account-reminder', 'askalert_account_link_reminder', { request_ref: 'WA-1' }];
      const old = await attempt(ctx, 'old', LISTED);
      delete KINDS.old;
      assert.equal(old.sent.length, 0);
      assert.deepEqual(old.outcome, ['failed', 'no_template']);
    },
  },
];
