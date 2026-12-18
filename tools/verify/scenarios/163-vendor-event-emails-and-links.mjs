import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createVendor } from '../helpers.mjs';

export const title = 'Vendor event emails: one queue row per notice, own switch, retries; links repaired; vendors-contacted copy';

const repo = join(import.meta.dirname, '..', '..', '..');
const service = { role: 'service_role' };

const notify = (admin, userId, eventType, { title = 'A notice', url = '/vendor/', mode = 'vendor' } = {}) =>
  admin.query(
    `insert into public.notifications (user_id, event_type, title, body, url, mode)
     values ($1, $2, $3, 'Body text.', $4, $5) returning id`,
    [String(userId), eventType, title, url, mode],
  ).then((r) => r.rows[0].id);

// The vendor's own review-result email (made when the test vendor was approved) is not what these tests are about.
const rowsFor = async (admin, userId) =>
  (
    await admin.query(
      `select * from public.vendor_status_emails
        where user_id = $1 and kind not in ('submitted', 'needs_info', 'approved', 'reinstated', 'rejected', 'suspended')
        order by created_at, id`,
      [userId],
    )
  ).rows;

const setSwitch = (admin, key, enabled) =>
  admin.query(
    `insert into public.app_settings (key, value) values ($1, jsonb_build_object('enabled', $2::boolean))
     on conflict (key) do update set value = excluded.value`,
    [key, enabled],
  );

const claim = (as, limit = 50) =>
  as(service, (c) => c.query('select * from public.claim_vendor_status_emails($1)', [limit])).then((r) => r.rows);
const finish = (as, id, result, note = null) =>
  as(service, (c) => c.query('select public.finish_vendor_status_email($1, $2, $3, null)', [id, result, note]));

export const tests = [
  {
    name: 'every vendor notice queues exactly one email row, with the right kind; review results and non-vendor notices queue none here',
    async run(ctx) {
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await ctx.admin.query("update public.vendor_status_emails set status = 'skipped' where status = 'pending'");
      await notify(ctx.admin, vendor.userId, 'vendor_lead', { title: 'New lead', url: '/vendor/leads/' });
      await notify(ctx.admin, vendor.userId, 'vendor_lead', { title: 'Reminder: a lead is still open', url: '/vendor/leads/' });
      await notify(ctx.admin, vendor.userId, 'chat_message', { url: '/vendor/chat/open/?id=x' });
      await notify(ctx.admin, vendor.userId, 'quote_accepted');
      await notify(ctx.admin, vendor.userId, 'booking.paid');
      await notify(ctx.admin, vendor.userId, 'visit_reminder_24h');
      await notify(ctx.admin, vendor.userId, 'payout.paid');
      await notify(ctx.admin, vendor.userId, 'wa_allowance_soft');
      await notify(ctx.admin, vendor.userId, 'something_new');
      // Not queued here: a review result (it has its own email), and a notice that is not for a vendor.
      await notify(ctx.admin, vendor.userId, 'vendor_status');
      await notify(ctx.admin, vendor.userId, 'vendor.approved');
      await notify(ctx.admin, vendor.userId, 'quotes_ready', { url: '/app/requests/', mode: 'buyer' });
      const kinds = (await rowsFor(ctx.admin, vendor.userId)).map((r) => r.kind);
      assert.deepEqual(kinds, [
        'new_lead', 'lead_reminder', 'buyer_message', 'quote_accepted', 'booking_confirmed',
        'visit_reminder', 'payout', 'plan_allowance', 'update',
      ]);
    },
  },
  {
    name: 'a notice is never queued twice (one row per notification)',
    async run(ctx) {
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const id = await notify(ctx.admin, vendor.userId, 'vendor_lead');
      await assert.rejects(
        ctx.admin.query("insert into public.vendor_status_emails (notification_id, user_id, kind) values ($1, $2, 'new_lead')", [id, vendor.userId]),
        /duplicate key|unique/,
      );
      assert.equal((await rowsFor(ctx.admin, vendor.userId)).length, 1);
    },
  },
  {
    name: 'event emails have their own switch, off by default; review results keep theirs',
    async run(ctx) {
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await ctx.admin.query("update public.vendor_status_emails set status = 'skipped' where status = 'pending'");
      await notify(ctx.admin, vendor.userId, 'vendor_lead');
      const defaults = (await ctx.admin.query("select value from public.app_settings where key = 'notifications.vendor_event_email'")).rows[0];
      assert.deepEqual(defaults.value, { enabled: false });
      await setSwitch(ctx.admin, 'notifications.vendor_status_email', true);
      await setSwitch(ctx.admin, 'notifications.vendor_event_email', false);
      let rows = await claim(ctx.as);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].kind, 'new_lead');
      assert.equal(rows[0].email_enabled, false);
      await ctx.admin.query("update public.vendor_status_emails set claimed_at = null where user_id = $1", [vendor.userId]);
      await setSwitch(ctx.admin, 'notifications.vendor_event_email', true);
      rows = await claim(ctx.as);
      assert.equal(rows[0].email_enabled, true);
      await setSwitch(ctx.admin, 'notifications.vendor_status_email', false);
      await setSwitch(ctx.admin, 'notifications.vendor_event_email', false);
    },
  },
  {
    name: 'a failed send backs off and is tried again, five tries in all; a sent one is never claimed again',
    async run(ctx) {
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await ctx.admin.query("update public.vendor_status_emails set status = 'skipped' where status = 'pending'");
      await notify(ctx.admin, vendor.userId, 'payout.failed');
      const [row] = await claim(ctx.as);
      await finish(ctx.as, row.outbox_id, 'failed', 'resend_http_500');
      let state = (await rowsFor(ctx.admin, vendor.userId))[0];
      assert.equal(state.status, 'pending');
      assert.equal(state.attempts, 1);
      assert.ok(new Date(state.not_before) > new Date());
      for (let i = 0; i < 4; i += 1) {
        await ctx.admin.query('update public.vendor_status_emails set not_before = null, claimed_at = null where id = $1', [row.outbox_id]);
        await finish(ctx.as, row.outbox_id, 'failed', 'resend_http_500');
      }
      state = (await rowsFor(ctx.admin, vendor.userId))[0];
      assert.equal(state.status, 'failed');
      assert.equal(state.attempts, 5);

      const other = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await notify(ctx.admin, other.userId, 'payout.paid');
      const [fresh] = (await claim(ctx.as)).filter((r) => r.user_id === other.userId);
      await finish(ctx.as, fresh.outbox_id, 'sent', 'sent_resend');
      assert.equal((await claim(ctx.as)).filter((r) => r.user_id === other.userId).length, 0);
    },
  },
  {
    name: 'a notice is stored with a link the static export serves, whatever shape was written',
    async run(ctx) {
      const id = '3f2b7c1e-8a44-4d59-9f0e-5a7d2c9b1e60';
      const cases = [
        [`/app/request/${id}`, `/app/request/open/?id=${id}`],
        [`/app/request/${id}/success`, `/app/request/done/?id=${id}`],
        // Repaired by migration 28 (notifications_a_fix_link), which runs first.
        [`/app/requests/detail/?id=${id}`, '/app/requests/'],
        [`/app/invoice/?id=${id}`, `/checkout/?id=${id}`],
        [`/app/chat/${id}`, `/app/chat/open/?id=${id}`],
        ['/app/?tab=plan', '/app/plan/'],
        ['/app/?tab=credits', '/app/credits/'],
        ['/app/?help=1', '/app/help/'],
        ['/vendor/?tab=profile', '/vendor/profile/'],
        ['/vendor/bank-account/', '/vendor/account/payout/'],
        [`/app/request/open/?id=${id}`, `/app/request/open/?id=${id}`],
        ['/app/requests/', '/app/requests/'],
      ];
      for (const [written, expected] of cases) {
        const noteId = await notify(ctx.admin, '00000000-0000-0000-0000-000000000099', 'reminder', { url: written, mode: 'buyer' });
        const stored = (await ctx.admin.query('select url from public.notifications where id = $1', [noteId])).rows[0].url;
        assert.equal(stored, expected, written);
      }
    },
  },
  {
    name: 'the vendors-contacted notice no longer says names stay private; other notices are unchanged',
    async run(ctx) {
      const copy = (m) => ctx.admin.query('select public.buyer_milestone_copy($1) as c', [m]).then((r) => r.rows[0].c);
      assert.equal((await copy('vendors_contacted')).body, 'We asked vendors for quotes. Contact details stay private until you book.');
      assert.equal((await copy('request_received')).body, 'AskAlert is matching verified vendors near you.');
      assert.equal((await copy('first_quote')).title, 'First quote in');
    },
  },
];
