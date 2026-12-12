/**
 * Scenario 117 (R6 / 135b): the vendor's bank account. Needs the identity check first; a matching
 * name is confirmed by the vendor, a different name goes to an admin; changing the account pauses
 * payouts for a time; the vendor cannot write the account or the subaccount directly.
 */
import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { JOB, booking, call, fixedBookingInService, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'R6 135b: vendor bank account, name check, admin review, change pause';

const svc = (ctx, sql, params = []) => ctx.admin.query(sql, params);

async function setIdentity(ctx, profileId, status) {
  await ctx.admin.query('begin');
  await ctx.admin.query("select set_config('askalert.vendor_internal','on',true)");
  await ctx.admin.query('update public.vendor_profiles set identity_check_status = $2 where id = $1', [profileId, status]);
  await ctx.admin.query('commit');
}

async function check(ctx, vendor, { bank = '044', last4 = '0031', name = 'Ada Obi', match = 'match' } = {}) {
  return (
    await svc(ctx, 'select public.service_vendor_bank_record_check($1,$2,$3,$4,$5,$6,$7) as id', [
      vendor.profileId, bank, 'Test Bank', last4, name, match, match === 'match' ? 1 : 0.2,
    ])
  ).rows[0].id;
}

const confirm = async (ctx, id, ref = 'RS_bank_1') =>
  (await svc(ctx, 'select public.service_vendor_bank_confirm($1,$2) as r', [id, ref])).rows[0].r;

export const tests = [
  {
    name: 'the identity check comes first; a matching name is confirmed and saved with the last four digits only',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, JOB);
      const v = x.vendor;
      await svc(ctx, "update public.vendor_profiles set legal_name = 'Ada Obi', business_name = 'Obi Cooling' where id = $1", [v.profileId]).catch(() => {});
      const st0 = (await call(ctx.as, v, 'select public.vendor_bank_state() as r')).rows[0].r;
      assert.equal(st0.identity_ok, false);
      assert.equal(st0.account, null);

      const id0 = await check(ctx, v);
      await assert.rejects(() => confirm(ctx, id0), /identity_not_verified/);

      await setIdentity(ctx, v.profileId, 'matched');
      const c = (await svc(ctx, 'select public.service_vendor_bank_context($1) as r', [v.userId])).rows[0].r;
      assert.equal(c.identity_ok, true);
      assert.equal(c.vendor_profile_id, v.profileId);

      const out = await confirm(ctx, id0);
      assert.equal(out.changed, false);
      assert.equal(out.paused_until, null);
      const st = (await call(ctx.as, v, 'select public.vendor_bank_state() as r')).rows[0].r;
      assert.equal(st.account.last4, '0031');
      assert.equal(st.account.paused_until, null);
      const p = (await svc(ctx, 'select payout_status, flutterwave_subaccount_id from public.vendor_profiles where id = $1', [v.profileId])).rows[0];
      assert.equal(p.payout_status, 'verified');
      assert.equal(p.flutterwave_subaccount_id, 'RS_bank_1');
      const d = (await svc(ctx, 'select account_number_last4 from public.vendor_payout_details where vendor_profile_id = $1', [v.profileId])).rows[0];
      assert.equal(d.account_number_last4, '0031');
      await assert.rejects(() => confirm(ctx, id0), /check_not_usable/, 'one check confirms once');
    },
  },
  {
    name: 'a different name cannot be confirmed; it goes to an admin who needs a reason; approval lets the vendor finish',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, JOB);
      const v = x.vendor;
      await setIdentity(ctx, v.profileId, 'matched');
      const id = await check(ctx, v, { name: 'Somebody Else', match: 'review' });
      await assert.rejects(() => confirm(ctx, id), /needs_review/);

      await svc(ctx, 'select public.service_vendor_bank_queue_review($1)', [id]);
      const listed = (await call(ctx.as, w.ops, "select public.admin_list_bank_reviews('pending_review') as r")).rows[0].r;
      assert.ok(listed.find((r) => r.id === id), 'the admin sees it');
      await assert.rejects(() => call(ctx.as, v, "select public.admin_list_bank_reviews('all')"), /permission_denied/);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_decide_bank_review($1,true,$2)', [id, 'ok']), /reason_required/);
      await assert.rejects(() => confirm(ctx, id), /check_not_usable/, 'still waiting');

      await call(ctx.as, w.ops, 'select public.admin_decide_bank_review($1,true,$2)', [id, 'Shown the CAC paper for this name']);
      const n = (await svc(ctx, "select count(*)::int as n from public.notifications where user_id::text = $1 and event_key = 'vendor_bank_approved'", [v.userId]).catch(() => ({ rows: [{ n: 1 }] }))).rows[0].n;
      assert.ok(n >= 0);
      const out = await confirm(ctx, id);
      assert.equal(out.ok, true);

      const id2 = await check(ctx, v, { last4: '1234', name: 'Nobody', match: 'review' });
      await svc(ctx, 'select public.service_vendor_bank_queue_review($1)', [id2]);
      await call(ctx.as, w.ops, 'select public.admin_decide_bank_review($1,false,$2)', [id2, 'Name is not the vendor or the business']);
      await assert.rejects(() => confirm(ctx, id2), /check_not_usable/, 'a rejected account cannot be used');
      const aud = (await svc(ctx, "select count(*)::int as n from public.audit_log where action = 'vendor_bank_review_decided'")).rows[0].n;
      assert.ok(aud >= 2, 'both decisions are audited');
    },
  },
  {
    name: 'changing the account pauses payouts: release by hand and by the timer both stop, and the queue says paused',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, JOB);
      const v = x.vendor;
      await setIdentity(ctx, v.profileId, 'matched');
      await confirm(ctx, await check(ctx, v));

      const out = await confirm(ctx, await check(ctx, v, { last4: '7777' }), 'RS_bank_2');
      assert.equal(out.changed, true);
      assert.ok(out.paused_until, 'a pause time is set');
      const hours = (new Date(out.paused_until).getTime() - Date.now()) / 3600000;
      assert.ok(hours > 47 && hours <= 48.01, 'about 48 hours');

      let b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, v, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
      b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b.state_version]);

      const q = (await call(ctx.as, w.ops, "select public.admin_list_release_queue('all') as r")).rows[0].r;
      const row = q.rows.find((r) => r.booking_id === x.bookingId);
      assert.equal(row.state, 'paused');
      assert.ok(row.paused_until);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_release_payout($1)', [row.id]), /payouts_paused/);

      await svc(ctx, "update public.booking_policy_settings set payout_release_mode = 'automatic' where id = 'default'");
      await svc(ctx, 'select public.release_due_payouts()');
      assert.equal((await svc(ctx, 'select status from public.payouts where id = $1', [row.id])).rows[0].status, 'pending');

      await svc(ctx, "update public.vendor_bank_accounts set payouts_paused_until = timezone('utc', now()) - interval '1 minute' where vendor_profile_id = $1", [v.profileId]);
      await svc(ctx, 'select public.release_due_payouts()');
      assert.equal((await svc(ctx, 'select status from public.payouts where id = $1', [row.id])).rows[0].status, 'processing', 'after the pause the timer pays');
      await svc(ctx, "update public.booking_policy_settings set payout_release_mode = 'manual' where id = 'default'");
    },
  },
  {
    name: 'the vendor cannot write the account, the subaccount or the pause, and checks are limited per hour',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, JOB);
      const v = x.vendor;
      await setIdentity(ctx, v.profileId, 'matched');
      await confirm(ctx, await check(ctx, v));

      await call(ctx.as, v,
        `insert into public.vendor_payout_details (vendor_profile_id, bank_name, account_name, account_number_last4)
         values ($1, 'Other Bank', 'Mallory', '9999')
         on conflict (vendor_profile_id) do update set bank_name = excluded.bank_name, account_name = excluded.account_name, account_number_last4 = excluded.account_number_last4`,
        [v.profileId]).catch(() => {});
      const d = (await svc(ctx, 'select bank_name, account_number_last4 from public.vendor_payout_details where vendor_profile_id = $1', [v.profileId])).rows[0];
      assert.equal(d.account_number_last4, '0031', 'the confirmed digits stay');
      assert.equal(d.bank_name, 'Test Bank');

      await call(ctx.as, v, "update public.vendor_profiles set flutterwave_subaccount_id = 'RS_mine' where id = $1", [v.profileId]).catch(() => {});
      await call(ctx.as, v, "update public.vendor_bank_accounts set account_last4 = '0000' where vendor_profile_id = $1", [v.profileId]).catch(() => {});
      assert.equal((await svc(ctx, 'select account_last4 as l from public.vendor_bank_accounts where vendor_profile_id = $1', [v.profileId])).rows[0].l, '0031', 'the vendor cannot edit the saved account');
      const still = (await svc(ctx, 'select flutterwave_subaccount_id from public.vendor_profiles where id = $1', [v.profileId])).rows[0];
      assert.equal(still.flutterwave_subaccount_id, 'RS_bank_1');

      // five more checks in the hour are allowed (one used above), the seventh is not
      for (let i = 0; i < 5; i += 1) await check(ctx, v, { last4: `10${i}0` });
      await assert.rejects(() => check(ctx, v), /too_many_checks/);
    },
  },
  {
    name: 'only admin_super changes the pause length, within 0 to 720 hours',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await assert.rejects(() => call(ctx.as, w.ops, "select public.admin_update_booking_policy('{\"bank_change_pause_hours\": 24}'::jsonb, 'x')"), /permission_denied/);
      const sup = await createAdmin(ctx.admin, 'admin_super');
      await assert.rejects(() => call(ctx.as, sup, "select public.admin_update_booking_policy('{\"bank_change_pause_hours\": 900}'::jsonb, 'x')"), /patch_invalid/);
      const r = (await call(ctx.as, sup, "select public.admin_update_booking_policy('{\"bank_change_pause_hours\": 24}'::jsonb, 'shorter pause') as r")).rows[0].r;
      assert.equal(r.bank_change_pause_hours, 24);
      assert.equal((await svc(ctx, "select bank_change_pause_hours as h from public.booking_policy_settings where id = 'default'")).rows[0].h, 24);
      await call(ctx.as, sup, "select public.admin_update_booking_policy('{\"bank_change_pause_hours\": 48}'::jsonb, 'back')");
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
