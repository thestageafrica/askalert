/**
 * Scenario 180: migrations 131 and 132.
 *  131: the vendor-lead push fallback records 'not_attempted', never 'sent', because no push is sent.
 *  132: the five buyer milestones that fell back to "There is an update on your ask." have their own fixed copy.
 * Values are made up; no real data.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const title = 'Lead push fallback is honest; five milestones have fixed copy';

const FIVE = ['inspection_scheduled', 'check_in_code', 'quote_ready_approve', 'job_started', 'claim_update'];

export const tests = [
  {
    name: 'a vendor with a device and no WhatsApp: the push row says not_attempted (reason no_vendor_push_path), never sent, and the in-app notice and email row are still written',
    async run({ admin }) {
      const userId = randomUUID();
      const leadId = randomUUID();
      // The lead and request are made-up ids: foreign keys on the attempts table are switched off for this test only.
      await admin.query('alter table public.lead_delivery_attempts disable trigger all');
      try {
        await admin.query("insert into public.push_subscriptions (user_id, endpoint, keys) values ($1, 'https://push.invalid/x', '{}'::jsonb)", [userId]);
        const out = (await admin.query("select public.request_lead_channel_fallbacks($1, null, null, $2, 'A new request', 'quiet_hours') as r", [leadId, userId])).rows[0].r;
        assert.deepEqual(out.push, { status: 'not_attempted', reason: 'no_vendor_push_path' });
        const rows = (await admin.query('select channel, status, reason from public.lead_delivery_attempts where lead_id = $1 order by channel', [leadId])).rows;
        assert.deepEqual(rows.map((r) => `${r.channel}:${r.status}`), ['email:skipped', 'push:not_attempted']);
        assert.equal((await admin.query("select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'vendor_lead'", [userId])).rows[0].n, 1);
        // No device: still honest, and still no notice.
        const other = randomUUID();
        const none = (await admin.query("select public.request_lead_channel_fallbacks($1, null, null, $2, 'x', 'quiet_hours') as r", [leadId, other])).rows[0].r;
        assert.deepEqual(none.push, { status: 'skipped', reason: 'no_push_subscription' });
        // The constraint still refuses made-up statuses.
        await assert.rejects(admin.query("insert into public.lead_delivery_attempts (lead_id, channel, status) values ($1, 'push', 'made_up')", [leadId]));
      } finally {
        await admin.query('delete from public.lead_delivery_attempts where lead_id = $1', [leadId]);
        await admin.query('delete from public.notifications where user_id in (select user_id from public.push_subscriptions where endpoint = $1)', ['https://push.invalid/x']);
        await admin.query("delete from public.push_subscriptions where endpoint = 'https://push.invalid/x'");
        await admin.query('alter table public.lead_delivery_attempts enable trigger all');
      }
    },
  },
  {
    name: 'the five milestones have their own title and body, none is the generic line, none carries a digit, a name field or money wording; every other milestone is unchanged',
    async run({ admin }) {
      const copy = async (m) => (await admin.query('select public.buyer_milestone_copy($1) as c', [m])).rows[0].c;
      for (const m of FIVE) {
        const c = await copy(m);
        assert.ok(c.title && c.body, m);
        assert.ok(!/update on your ask/i.test(c.body), `${m} is not the generic line`);
        assert.ok(!/\d|₦|budget|escrow|\bheld?\b|protected funds|release funds|safekeeping|paystack/i.test(`${c.title} ${c.body}`), `${m} copy`);
      }
      assert.equal((await copy('first_quote')).title, 'First quote in');
      assert.equal((await copy('vendors_contacted')).title, 'Vendors contacted');
      assert.match((await copy('something_unknown')).body, /update on your ask/i, 'an unknown milestone still gets the generic line');
    },
  },
  {
    name: 're-applying migration 105 on top does not lose the five (the wrapper calls the base)',
    async run({ admin }) {
      const { readFileSync } = await import('node:fs');
      await admin.query(readFileSync(new URL('../../../supabase/migrations/20261211000105_vendor_event_emails_and_links.sql', import.meta.url), 'utf8'));
      const c = (await admin.query("select public.buyer_milestone_copy('check_in_code') as c")).rows[0].c;
      assert.equal(c.title, 'Your check-in code');
    },
  },
];
