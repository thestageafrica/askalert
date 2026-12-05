import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 89: watchdogs, dedupe, funnel, health';

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

export const tests = [
  {
    name: 'detectors notify once, audit system actor, funnel and health respond',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const vendor = await createVendor(admin, as, { status: 'approved' });

      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p89.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'P89')
         on conflict (id) do nothing`,
        [buyer],
      );

      const requestId = randomUUID();
      const missionId = randomUUID();
      await admin.query(
        `insert into public.requests (
           id, buyer_user_id, category_slug, area_slug, need_payload, status, lifecycle,
           created_at, updated_at
         ) values (
           $1, $2, 'laundry', 'lagos:lekki', '{"title":"Stuck ask"}'::jsonb, 'active', 'MATCHING',
           timezone('utc', now()) - interval '10 hours',
           timezone('utc', now()) - interval '10 hours'
         )`,
        [requestId, buyer],
      );
      await admin.query(
        `insert into public.missions (id, request_id, status, state_entered_at)
         values ($1, $2, 'SEARCHING', timezone('utc', now()) - interval '10 hours')`,
        [missionId, requestId],
      );

      // Pending payment past SLA
      await admin.query(
        `insert into public.payments (
           buyer_user_id, vendor_profile_id, purpose, amount_minor, currency, status, provider,
           created_at, updated_at
         ) values (
           $1, $2, 'booking', 10000, 'NGN', 'pending', 'sandbox',
           timezone('utc', now()) - interval '3 hours',
           timezone('utc', now()) - interval '3 hours'
         )`,
        [buyer, vendor.profileId],
      );

      await admin.query(
        `update public.watchdog_settings
            set lifecycle_sla_hours = 1,
                unpaid_booking_hours = 1,
                payment_unverified_hours = 1,
                auto_remedies_enabled = false
          where id = 'default'`,
      );

      const run1 = (
        await admin.query(`select public.watchdog_run_detectors() as r`)
      ).rows[0].r;
      assert.equal(run1.ok, true);
      assert.ok(run1.counts.lifecycle_stuck >= 1);
      assert.ok(run1.counts.payments_unverified >= 1);

      const dedupeKey = `watchdog:lifecycle:MATCHING:${requestId}`;
      const alerts = (
        await admin.query(
          `select count(*)::int as n from public.admin_notifications where dedupe_key = $1`,
          [dedupeKey],
        )
      ).rows[0].n;
      assert.equal(alerts, 1);

      const run2 = (
        await admin.query(`select public.watchdog_run_detectors() as r`)
      ).rows[0].r;
      assert.equal(run2.ok, true);
      const alerts2 = (
        await admin.query(
          `select count(*)::int as n from public.admin_notifications where dedupe_key = $1`,
          [dedupeKey],
        )
      ).rows[0].n;
      assert.equal(alerts2, 1, 'dedupe keeps a single alert');

      const audits = (
        await admin.query(
          `select count(*)::int as n from public.audit_log
            where actor = 'system' and action = 'watchdog_run'`,
        )
      ).rows[0].n;
      assert.ok(audits >= 1);

      const funnel = (
        await call(as, ops, 'select public.admin_loop_funnel(null, null) as r')
      ).rows[0].r;
      assert.ok(typeof funnel.requests === 'number');

      const health = (
        await call(as, ops, 'select public.admin_loop_health() as r')
      ).rows[0].r;
      assert.equal(health.ok, true);

      const weekly = (
        await admin.query(`select public.watchdog_weekly_summary() as r`)
      ).rows[0].r;
      assert.equal(weekly.ok, true);

      const adminRun = (
        await call(as, ops, 'select public.admin_run_watchdogs() as r')
      ).rows[0].r;
      assert.equal(adminRun.ok, true);
    },
  },
];
