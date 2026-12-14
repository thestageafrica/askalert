/**
 * Scenario 131 (Prompt 137): a fresh photo of who is coming. Off until switched on; the vendor cannot
 * arrive or start without it; the buyer sees it only after the scan and can say it is not the person;
 * a late photo gives the buyer choices; no client reads the table or the bucket; photos are deleted.
 * The five-minute life of the photo link is set by the visit-photo function and is not testable here.
 */
import assert from 'node:assert/strict';
import { createAdmin, setLocked, signedIn } from '../helpers.mjs';
import { call, fixedBookingInService, inspectionBookingWithFeePaid, makeWorld, newBuyer } from '../p13x-fixtures.mjs';

export const title = 'Visit photo: who is coming, before every visit';

const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
const count = async (ctx, sql, params) => (await one(ctx, sql, params)).n;
const hours = (h) => new Date(Date.now() + h * 3600000).toISOString();

/** The switch is global, so each test turns it off again for the scenarios that follow. */
function withPhotos(run) {
  return async (ctx) => {
    await ctx.admin.query("update public.visit_photo_settings set enabled = true, retake_limit = 3 where id = 'default'");
    try {
      await run(ctx);
    } finally {
      await ctx.admin.query("update public.visit_photo_settings set enabled = false, retake_limit = 3 where id = 'default'");
    }
  };
}

const setVisit = (ctx, bookingId, h) =>
  ctx.admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [bookingId, hours(h)]);

async function visitBooking(ctx, { inHours = 3 } = {}) {
  const w = await makeWorld(ctx, { policy: 'required' });
  const x = await inspectionBookingWithFeePaid(ctx, w);
  await call(ctx.as, x.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [x.bookingId, hours(72), '']);
  await setVisit(ctx, x.bookingId, inHours);
  return { ...x, w, buyer: w.buyer };
}

const state = async (ctx, who, bookingId) =>
  (await call(ctx.as, who, 'select public.get_visit_check($1) as r', [bookingId])).rows[0].r;
const start = async (ctx, x, name = 'Tunde', isOwner = false) =>
  (await call(ctx.as, x.vendor, 'select public.vendor_start_visit_photo($1, $2, $3, false) as r', [x.bookingId, name, isOwner])).rows[0].r;
const submit = (ctx, x, checkId) => call(ctx.as, x.vendor, 'select public.vendor_submit_visit_photo($1)', [checkId]);
const upload = (ctx, path) =>
  ctx.admin.query("insert into storage.objects (bucket_id, name) values ('visit-photos', $1)", [path]);
const scan = (ctx, checkId, clean = true) => ctx.admin.query('select public.record_visit_photo_scan($1, $2)', [checkId, clean]);

/** Capture, upload, submit and a clean scan. */
async function photo(ctx, x, name, isOwner) {
  const s = await start(ctx, x, name, isOwner);
  await upload(ctx, s.path);
  await submit(ctx, x, s.check_id);
  await scan(ctx, s.check_id);
  return s;
}

const arrive = (ctx, x) => call(ctx.as, x.vendor, 'select public.booking_vendor_arrive($1, null)', [x.bookingId]);
const respond = (ctx, who, checkId, yes) =>
  call(ctx.as, who, 'select public.buyer_respond_visit_photo($1, $2)', [checkId, yes]);
const jobs = (ctx, type, checkId) =>
  count(ctx, "select count(*)::int as n from pgmq.q where message->>'type' = $1 and message->>'check_id' = $2", [type, checkId]);

export const tests = [
  {
    name: 'switched off, nothing changes; a service marked none needs no photo',
    async run(ctx) {
      const off = await visitBooking(ctx);
      assert.equal((await state(ctx, off.vendor, off.bookingId)).required, false);
      await arrive(ctx, off);
      await withPhotos(async () => {
        const x = await visitBooking(ctx);
        assert.equal((await state(ctx, x.vendor, x.bookingId)).required, true);
        await assert.rejects(
          call(ctx.as, x.vendor, "select public.admin_set_visit_photo_rule($1, $2, 'none')", [x.w.cat, x.w.svc]),
          /permission_denied/,
        );
        await call(ctx.as, x.w.ops, "select public.admin_set_visit_photo_rule($1, $2, 'none')", [x.w.cat, x.w.svc]);
        assert.equal((await state(ctx, x.vendor, x.bookingId)).required, false);
        await arrive(ctx, x);
      })(ctx);
    },
  },
  {
    name: 'the vendor cannot check in or finish the visit without a photo; the buyer sees it after the scan, with no match badge',
    run: withPhotos(async (ctx) => {
      const x = await visitBooking(ctx, { inHours: 72 });
      await assert.rejects(start(ctx, x), /visit_photo_not_open/);
      await setVisit(ctx, x.bookingId, 3);
      await assert.rejects(arrive(ctx, x), /visit_photo_required/);
      await assert.rejects(
        call(ctx.as, x.vendor, 'select public.booking_vendor_mark_visit_done($1, 1)', [x.bookingId]),
        /visit_photo_required/,
      );
      await assert.rejects(start(ctx, x, 'Tunde 08012345678'), /visitor_name_invalid/);
      await assert.rejects(
        call(ctx.as, x.buyer, 'select public.vendor_start_visit_photo($1, $2, false, false)', [x.bookingId, 'Tunde']),
        /not_authorised/,
      );
      const s = await start(ctx, x, 'Tunde', true);
      await assert.rejects(submit(ctx, x, s.check_id), /visit_photo_missing_file/);
      await upload(ctx, s.path);
      await submit(ctx, x, s.check_id);
      assert.equal(await jobs(ctx, 'scan_visit_photo', s.check_id), 1);
      assert.equal((await state(ctx, x.buyer, x.bookingId)).check, null, 'not shown before the scan');
      await assert.rejects(call(ctx.as, x.buyer, 'select public.visit_photo_view($1)', [s.check_id]), /not_authorised/);
      await scan(ctx, s.check_id);
      const seen = await state(ctx, x.buyer, x.bookingId);
      assert.equal(seen.check.status, 'sent');
      assert.equal(seen.check.visitor_first_name, 'Tunde');
      assert.equal(seen.check.is_owner, true);
      assert.equal(seen.check.matched, false, 'no comparison ran, so no badge');
      assert.match(seen.booking_ref, /^BK-/);
      const link = (await call(ctx.as, x.buyer, 'select public.visit_photo_view($1) as r', [s.check_id])).rows[0].r;
      assert.equal(link.path, s.path);
      assert.equal(
        await count(ctx, "select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'visit_photo_sent'", [x.buyer]),
        1,
      );
      await arrive(ctx, x);
    }),
  },
  {
    name: 'clients read neither the table nor the bucket, and only the pending path can be uploaded',
    run: withPhotos(async (ctx) => {
      const x = await visitBooking(ctx);
      const s = await start(ctx, x);
      const stranger = await newBuyer(ctx.admin);
      const put = (who, name) =>
        call(ctx.as, who, "insert into storage.objects (bucket_id, name) values ('visit-photos', $1)", [name]);
      await assert.rejects(put(stranger, s.path), /row-level security|permission denied/);
      await assert.rejects(put(x.vendor, `${x.bookingId}/other.jpg`), /row-level security|permission denied/);
      await put(x.vendor, s.path);
      await submit(ctx, x, s.check_id);
      await scan(ctx, s.check_id);
      for (const who of [x.buyer, x.vendor.userId, stranger]) {
        await assert.rejects(
          ctx.as(signedIn(who), (c) => c.query('select * from public.visit_safety_checks')),
          /permission denied/,
        );
        const objects = await ctx.as(signedIn(who), (c) => c.query("select name from storage.objects where bucket_id = 'visit-photos'"))
          .then((r) => r.rows.length, () => 0);
        assert.equal(objects, 0);
      }
      await assert.rejects(state(ctx, stranger, x.bookingId), /not_authorised/);
      await assert.rejects(call(ctx.as, stranger, 'select public.visit_photo_view($1)', [s.check_id]), /not_authorised/);
      await assert.rejects(call(ctx.as, x.vendor, 'select public.visit_photo_view($1)', [s.check_id]), /not_authorised/);
      const staff = await createAdmin(ctx.admin, 'admin_support');
      await call(ctx.as, staff, 'select public.visit_photo_view($1)', [s.check_id]);
      assert.equal(
        await count(ctx, "select count(*)::int as n from public.audit_log where action = 'visit_photo_viewed' and record_id = $1", [s.check_id]),
        1,
      );
    }),
  },
  {
    name: 'retakes are limited, and a photo does not carry over to a visit moved past its validity',
    run: withPhotos(async (ctx) => {
      await ctx.admin.query("update public.visit_photo_settings set retake_limit = 1 where id = 'default'");
      const x = await visitBooking(ctx);
      await photo(ctx, x, 'Ada');
      await photo(ctx, x, 'Ada');
      await assert.rejects(start(ctx, x, 'Ada'), /visit_photo_retake_limit/);
      assert.equal((await state(ctx, x.vendor, x.bookingId)).satisfied, true);
      await setVisit(ctx, x.bookingId, 20);
      const moved = await state(ctx, x.vendor, x.bookingId);
      assert.equal(moved.satisfied, false);
      assert.equal(moved.captures_left, 2, 'a new visit time has its own retakes');
      await assert.rejects(arrive(ctx, x), /visit_photo_required/);
    }),
  },
  {
    name: 'this is the person confirms; this is not the person cancels, queues the full refund and reports the vendor',
    run: withPhotos(async (ctx) => {
      const yes = await visitBooking(ctx);
      const first = await photo(ctx, yes, 'Bola');
      await assert.rejects(respond(ctx, yes.vendor, first.check_id, false), /not_authorised/);
      await respond(ctx, yes.buyer, first.check_id, true);
      assert.equal((await state(ctx, yes.vendor, yes.bookingId)).check.status, 'buyer_confirmed');

      const x = await visitBooking(ctx);
      const s = await photo(ctx, x, 'Kunle');
      await respond(ctx, x.buyer, s.check_id, false);
      assert.equal((await one(ctx, 'select current_stage from public.bookings where id = $1', [x.bookingId])).current_stage, 'cancelled');
      const refund = await one(ctx, 'select reason_code, status, amount_minor from public.refund_requests where booking_id = $1', [x.bookingId]);
      assert.equal(refund.reason_code, 'wrong_person');
      assert.equal(refund.status, 'pending', 'the refund waits for approval');
      assert.equal(refund.amount_minor, 500000);
      assert.equal(
        await count(ctx, 'select count(*)::int as n from public.payouts where booking_id = $1 and status = \'pending\' and not frozen', [x.bookingId]),
        0,
      );
      assert.equal(
        await count(ctx, "select count(*)::int as n from public.booking_events where booking_id = $1 and event_key = 'visit_photo_refused'", [x.bookingId]),
        1,
      );
      assert.equal(
        await count(ctx, "select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'visit_photo_refused_vendor'", [x.vendor.userId]),
        1,
      );
      const desk = (await call(ctx.as, x.w.ops, 'select public.admin_visit_photo_desk() as r')).rows[0].r;
      const report = desk.reports.find((r) => r.booking_id === x.bookingId);
      assert.equal(report.check_id, s.check_id);
      await call(ctx.as, x.w.ops, "select public.admin_review_visit_photo($1, 'Checked with both sides', true)", [s.check_id]);
      assert.equal(
        await count(ctx, "select count(*)::int as n from public.vendor_strikes where booking_id = $1 and reason_code = 'wrong_person'", [x.bookingId]),
        1,
      );
    }),
  },
  {
    name: 'a late photo alerts both once; the buyer can go ahead without it or cancel',
    run: withPhotos(async (ctx) => {
      const x = await visitBooking(ctx, { inHours: 3 });
      await assert.rejects(
        call(ctx.as, x.buyer, "select public.buyer_decide_missing_photo($1, 'proceed')", [x.bookingId]),
        /wrong_stage/,
      );
      await setVisit(ctx, x.bookingId, 0.25);
      assert.equal((await state(ctx, x.buyer, x.bookingId)).late, true);
      await ctx.admin.query('select public.process_booking_timers()');
      await ctx.admin.query('select public.process_booking_timers()');
      for (const [user, key] of [[x.buyer, 'visit_photo_missing_buyer'], [x.vendor.userId, 'visit_photo_missing_vendor']]) {
        assert.equal(await count(ctx, 'select count(*)::int as n from public.notifications where user_id = $1 and event_type = $2', [user, key]), 1, key);
      }
      await call(ctx.as, x.buyer, 'select public.booking_propose_visit_change($1, $2::timestamptz, $3)', [x.bookingId, hours(48), '']);
      await call(ctx.as, x.buyer, "select public.buyer_decide_missing_photo($1, 'proceed')", [x.bookingId]);
      await arrive(ctx, x);

      const y = await visitBooking(ctx, { inHours: 0.25 });
      await call(ctx.as, y.buyer, "select public.buyer_decide_missing_photo($1, 'cancel')", [y.bookingId]);
      assert.equal((await one(ctx, 'select current_stage from public.bookings where id = $1', [y.bookingId])).current_stage, 'cancelled');
      const refund = await one(ctx, 'select reason_code, amount_minor from public.refund_requests where booking_id = $1', [y.bookingId]);
      assert.deepEqual([refund.reason_code, refund.amount_minor], ['vendor_cancelled', 500000]);
    }),
  },
  {
    name: 'a job cannot start without a photo, unless an admin overrides with a reason; a failed scan asks for a new one',
    run: withPhotos(async (ctx) => {
      const w = await makeWorld(ctx, { policy: 'none' });
      const x = await fixedBookingInService(ctx, w);
      const startJob = () => call(ctx.as, x.vendor, 'select public.vendor_start_booking($1)', [x.bookingId]);
      await assert.rejects(startJob(), /visit_photo_required/);
      const s = await start(ctx, x, 'Emeka');
      await upload(ctx, s.path);
      await submit(ctx, x, s.check_id);
      await scan(ctx, s.check_id, false);
      assert.equal(await jobs(ctx, 'delete_visit_photo', s.check_id), 1);
      await assert.rejects(startJob(), /visit_photo_required/);
      await assert.rejects(
        call(ctx.as, x.vendor, "select public.admin_override_visit_photo($1, 'long enough reason')", [x.bookingId]),
        /permission_denied/,
      );
      await assert.rejects(call(ctx.as, w.ops, "select public.admin_override_visit_photo($1, 'short')", [x.bookingId]), /reason_required/);
      await call(ctx.as, w.ops, "select public.admin_override_visit_photo($1, 'Camera broken, buyer agreed by phone')", [x.bookingId]);
      await startJob();
    }),
  },
  {
    name: 'scanner switched off: an admin approves or refuses before the buyer sees it; nothing is queued to scan',
    run: withPhotos(async (ctx) => {
      const x = await visitBooking(ctx);
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const support = await createAdmin(ctx.admin, 'admin_support');
      const flip = (on) =>
        call(ctx.as, sup, 'select public.admin_set_visit_photo_settings($1::jsonb)', [JSON.stringify({ scanner_enabled: on })]);
      const decide = (who, id, yes) => call(ctx.as, who, 'select public.admin_decide_visit_photo($1, $2)', [id, yes]);
      await flip(false);
      try {
        const s = await start(ctx, x, 'Femi');
        await upload(ctx, s.path);
        await submit(ctx, x, s.check_id);
        assert.equal(await jobs(ctx, 'scan_visit_photo', s.check_id), 0);
        const held = await state(ctx, x.buyer, x.bookingId);
        assert.deepEqual([held.check, held.waiting, held.satisfied], [null, 'awaiting_review', false]);
        await assert.rejects(call(ctx.as, x.buyer, 'select public.visit_photo_view($1)', [s.check_id]), /not_authorised/);
        await assert.rejects(arrive(ctx, x), /visit_photo_required/);
        const desk = (await call(ctx.as, support, 'select public.admin_visit_photo_desk() as r')).rows[0].r;
        assert.ok(desk.waiting.some((w) => w.check_id === s.check_id && w.status === 'awaiting_review'));
        await assert.rejects(decide(support, s.check_id, true), /permission_denied/);
        await assert.rejects(decide(x.buyer, s.check_id, true), /permission_denied/);
        await decide(x.w.ops, s.check_id, true);
        const shown = await state(ctx, x.buyer, x.bookingId);
        assert.deepEqual([shown.check.status, shown.waiting], ['sent', null]);
        assert.equal(
          await count(ctx, "select count(*)::int as n from public.audit_log where action = 'visit_photo_approved' and record_id = $1", [s.check_id]),
          1,
        );

        const again = await start(ctx, x, 'Femi');
        await upload(ctx, again.path);
        await submit(ctx, x, again.check_id);
        await decide(x.w.ops, again.check_id, false);
        assert.equal(await jobs(ctx, 'delete_visit_photo', again.check_id), 1);
        assert.equal((await state(ctx, x.buyer, x.bookingId)).check, null);
      } finally {
        await flip(true);
      }
    }),
  },
  {
    name: 'a scan that cannot run holds the photo back; staff scan it again but cannot approve it while the scanner is on',
    run: withPhotos(async (ctx) => {
      const x = await visitBooking(ctx);
      const s = await start(ctx, x, 'Sola');
      await upload(ctx, s.path);
      await submit(ctx, x, s.check_id);
      assert.equal((await state(ctx, x.buyer, x.bookingId)).waiting, 'scanning');
      const before = (await state(ctx, x.vendor, x.bookingId)).captures_left;
      await ctx.admin.query("select public.record_visit_photo_not_scanned($1, 'scanner_unreachable')", [s.check_id]);
      const held = await state(ctx, x.buyer, x.bookingId);
      assert.deepEqual([held.check, held.waiting], [null, 'not_scanned']);
      assert.equal((await state(ctx, x.vendor, x.bookingId)).captures_left, before + 1, 'an unscanned photo costs no retake');
      await assert.rejects(
        call(ctx.as, x.w.ops, 'select public.admin_decide_visit_photo($1, true)', [s.check_id]),
        /entry_not_open/,
      );
      await call(ctx.as, x.w.ops, 'select public.admin_rescan_visit_photo($1)', [s.check_id]);
      assert.equal(await jobs(ctx, 'scan_visit_photo', s.check_id), 2);
      await scan(ctx, s.check_id);
      assert.equal((await state(ctx, x.buyer, x.bookingId)).check.status, 'sent');
    }),
  },
  {
    name: 'a long scan keeps hold of its queue message; switching the scanner off covers vendor documents too',
    async run(ctx) {
      const { rows } = await ctx.admin.query("select pgmq.send('askalert_jobs', '{\"type\":\"t131\"}'::jsonb) as id");
      await ctx.admin.query('select public.extend_askalert_job($1, 300)', [rows[0].id]);
      assert.equal(
        await count(ctx, "select count(*)::int as n from pgmq.q where msg_id = $1 and vt > now() + interval '4 minutes'", [rows[0].id]),
        1,
      );
      await ctx.admin.query('delete from pgmq.q where msg_id = $1', [rows[0].id]);
      const had = await one(ctx, "select value from public.app_runtime_config where key = 'vendor_scanner_url'");
      await ctx.admin.query(
        "insert into public.app_runtime_config (key, value) values ('vendor_scanner_url', 'https://scanner.test') on conflict (key) do update set value = excluded.value",
      );
      const configured = async () => (await one(ctx, 'select public.vendor_scanner_configured() as on')).on;
      assert.equal(await configured(), true);
      await ctx.admin.query("update public.visit_photo_settings set scanner_enabled = false where id = 'default'");
      assert.equal(await configured(), false);
      await ctx.admin.query("update public.visit_photo_settings set scanner_enabled = true where id = 'default'");
      if (!had) await ctx.admin.query("delete from public.app_runtime_config where key = 'vendor_scanner_url'");
    },
  },
  {
    name: 'photos are deleted after the retention period, but not while a report is open; only a super admin changes settings',
    run: withPhotos(async (ctx) => {
      const x = await visitBooking(ctx);
      const s = await photo(ctx, x, 'Ngozi');
      await respond(ctx, x.buyer, s.check_id, false);
      await setLocked(ctx.admin, "set session_replication_role = 'replica'");
      await ctx.admin.query("update public.bookings set updated_at = timezone('utc', now()) - interval '40 days' where id = $1", [x.bookingId]);
      await ctx.admin.query("set session_replication_role = 'origin'");
      await ctx.admin.query('select public.process_booking_timers()');
      assert.equal(await jobs(ctx, 'delete_visit_photo', s.check_id), 0, 'kept while the report is open');
      await ctx.admin.query("update public.visit_safety_checks set report_reviewed_at = timezone('utc', now()) where id = $1", [s.check_id]);
      await ctx.admin.query('select public.process_booking_timers()');
      await ctx.admin.query('select public.process_booking_timers()');
      assert.equal(await jobs(ctx, 'delete_visit_photo', s.check_id), 1, 'queued once');

      await assert.rejects(
        call(ctx.as, x.w.ops, `select public.admin_set_visit_photo_settings('{"retention_days":10}'::jsonb)`),
        /permission_denied/,
      );
      const sup = await createAdmin(ctx.admin, 'admin_super');
      await call(ctx.as, sup, `select public.admin_set_visit_photo_settings('{"retention_days":30}'::jsonb)`);
      // Later scenarios expect no published test catalog.
      await ctx.admin.query("delete from public.catalog_versions where change_note = 'p13x'");
    }),
  },
];
