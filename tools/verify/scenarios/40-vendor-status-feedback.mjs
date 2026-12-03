import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addDocument,
  createAdmin,
  createVendor,
  queued,
  review,
  run,
  setLocked,
  submit,
  tickAll,
} from '../helpers.mjs';

export const title = 'Vendor status feedback: notifications, email queue, who may call what';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(here, '..', '..', '..', 'packages', 'db', 'src', 'vendor-steps.fixture.json'), 'utf8'),
);

const service = { role: 'service_role' };
const DENIED = /permission denied|not_authorised|row-level security/;

export async function setup({ admin }) {
  const superAdmin = await createAdmin(admin, 'admin_super');
  const ops = await createAdmin(admin, 'admin_operations');
  const support = await createAdmin(admin, 'admin_support');
  const readOnly = await createAdmin(admin, 'admin_readonly');
  const strangerId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [strangerId, `${strangerId}@plain.test`]);
  // The runner hands teardown only what setup returns, so the connection goes back too.
  return { admin, superAdmin, ops, support, readOnly, stranger: { userId: strangerId } };
}

export async function teardown({ admin }) {
  await admin.query(
    `insert into public.app_settings (key, value)
     values ('notifications.vendor_status_email', '{"enabled": false}'::jsonb)
     on conflict (key) do update set value = excluded.value`,
  );
  await admin.query("delete from public.app_runtime_config where key in ('functions_base_url', 'functions_auth_bearer', 'cron_shared_secret')");
  await admin.query('drop table if exists public.verify_net_calls');
  // Put the plain stand-in for pg_net back.
  await admin.query(`
    create or replace function net.http_post(
      url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
      headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000
    ) returns bigint language sql as $f$ select 1::bigint $f$`);
}

const notes = async (admin, userId) =>
  (
    await admin.query(
      `select id, title, body, url, data, read_at from public.notifications
       where user_id = $1 and event_type = 'vendor_status' order by created_at, id`,
      [userId],
    )
  ).rows;

const kinds = async (admin, userId) => (await notes(admin, userId)).map((n) => n.data.kind);

const mails = async (admin, userId) =>
  (await admin.query('select * from public.vendor_status_emails where user_id = $1 order by created_at, id', [userId]))
    .rows;

const emailSwitch = (admin, enabled) =>
  admin.query(
    `insert into public.app_settings (key, value)
     values ('notifications.vendor_status_email', jsonb_build_object('enabled', $1::boolean))
     on conflict (key) do update set value = excluded.value`,
    [enabled],
  );

/** Put every waiting email out of the way, so a test sees only its own. */
const clearQueue = (admin) =>
  admin.query("update public.vendor_status_emails set status = 'skipped', finished_at = now() where status = 'pending'");

const claim = (as, limit = 50) =>
  as(service, (c) => c.query('select * from public.claim_vendor_status_emails($1)', [limit])).then((r) => r.rows);

const finish = (as, id, result, note = null, hold = null) =>
  as(service, (c) => c.query('select public.finish_vendor_status_email($1, $2, $3, $4)', [id, result, note, hold]));

const mailRow = async (admin, id) =>
  (await admin.query('select * from public.vendor_status_emails where id = $1', [id])).rows[0];

/** One fresh queued email, alone in the queue. */
async function oneWaitingEmail(ctx) {
  const { admin } = ctx;
  await clearQueue(admin);
  const v = await queued(ctx);
  const [row] = await mails(admin, v.userId);
  return { v, id: row.id };
}

export const tests = [
  // --- The step table ------------------------------------------------------
  {
    name: 'the SQL step table matches the shared fixture the app tests read',
    async run({ admin }) {
      for (const [code, step] of fixture) {
        const { rows } = await admin.query('select public.vendor_step_for_item($1) as step', [code]);
        assert.equal(rows[0].step, step, `item "${code}"`);
      }
      const { rows } = await admin.query('select public.vendor_step_for_item(null) as step');
      assert.equal(rows[0].step, 'review');
    },
  },

  // --- Every status change tells the vendor -----------------------------------
  {
    name: 'submit: one in-app notification, linked to the vendor home, and one email queued',
    async run(ctx) {
      const { admin } = ctx;
      const v = await queued(ctx);
      const list = await notes(admin, v.userId);
      assert.equal(list.length, 1);
      assert.equal(list[0].title, 'We are checking your details');
      assert.equal(list[0].url, '/vendor/');
      assert.deepEqual(list[0].data, { kind: 'submitted', from: 'draft', to: 'pending_review' });
      const queue = await mails(admin, v.userId);
      assert.equal(queue.length, 1);
      assert.equal(queue[0].status, 'pending');
      assert.equal(queue[0].kind, 'submitted');
      assert.equal(queue[0].notification_id, list[0].id);
    },
  },
  {
    name: 'approve: tells the vendor and links to Leads',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tickAll(as, ops, v.profileId);
      await review(as, ops, v.profileId, 'approve');
      const list = await notes(admin, v.userId);
      assert.deepEqual(await kinds(admin, v.userId), ['submitted', 'approved']);
      assert.equal(list[1].title, 'You are approved');
      assert.equal(list[1].url, '/vendor/leads/');
    },
  },
  {
    name: 'needs info: the link goes to the step for the first item, and the body counts the items',
    async run(ctx) {
      const { admin, as, support } = ctx;
      const a = await queued(ctx);
      await review(as, support, a.profileId, 'request_info', {
        message: 'Please send a clearer photo.',
        items: ['doc:government_id', 'home_address'],
      });
      const [, two] = await notes(admin, a.userId);
      assert.equal(two.data.kind, 'needs_info');
      assert.equal(two.url, '/vendor/onboarding/?step=documents');
      assert.equal(two.body, 'We listed 2 things to fix. Open the app to see them.');

      const b = await queued(ctx);
      await review(as, support, b.profileId, 'request_info', { message: 'Your address is missing.', items: ['home_address'] });
      const [, one] = await notes(admin, b.userId);
      assert.equal(one.url, '/vendor/onboarding/?step=who');
      assert.equal(one.body, 'We listed 1 thing to fix. Open the app to see it.');
    },
  },
  {
    name: 'reject: the notification and the queued email never carry the admin message',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await review(as, ops, v.profileId, 'reject', {
        reason: 'ID does not match',
        message: 'The name on the ID did not match.',
      });
      const list = await notes(admin, v.userId);
      assert.equal(list[1].data.kind, 'rejected');
      assert.equal(list[1].url, '/vendor/');
      assert.ok(!list[1].body.includes('name on the ID'));
      assert.ok(!list[1].title.includes('name on the ID'));
      // The words live on the profile, for the vendor to read in the app.
      const { rows } = await admin.query('select review_reason from public.vendor_profiles where id = $1', [v.profileId]);
      assert.equal(rows[0].review_reason, 'The name on the ID did not match.');
    },
  },
  {
    name: 'suspend then unsuspend: paused, then back, with a Leads link',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tickAll(as, ops, v.profileId);
      await review(as, ops, v.profileId, 'approve');
      await review(as, ops, v.profileId, 'suspend', { reason: 'Repeated no-shows', message: 'Several no-shows.' });
      await review(as, ops, v.profileId, 'unsuspend', { reason: 'Reviewed and cleared' });
      assert.deepEqual(await kinds(admin, v.userId), ['submitted', 'approved', 'suspended', 'reinstated']);
      const list = await notes(admin, v.userId);
      assert.equal(list[2].title, 'Your account is paused');
      assert.equal(list[3].title, 'Your account is back');
      assert.equal(list[3].url, '/vendor/leads/');
    },
  },
  {
    name: 'any path that changes the status tells the vendor, even a direct server update',
    async run(ctx) {
      const { admin } = ctx;
      const v = await createVendor(admin, ctx.as, { withLiveFace: true, status: 'pending_review' });
      assert.deepEqual(await kinds(admin, v.userId), ['submitted']);
      await setLocked(admin, "update public.vendor_profiles set status = 'suspended' where id = $1", [v.profileId]);
      assert.deepEqual(await kinds(admin, v.userId), ['submitted', 'suspended']);
    },
  },
  {
    name: 'no status change, no notification: editing the profile or saving the same status is quiet',
    async run(ctx) {
      const { admin, as } = ctx;
      const v = await queued(ctx);
      await run(as, v, "update public.vendor_profiles set display_name = 'New Name' where id = $1", [v.profileId]);
      await setLocked(admin, "update public.vendor_profiles set status = 'pending_review' where id = $1", [v.profileId]);
      assert.deepEqual(await kinds(admin, v.userId), ['submitted']);
      assert.equal((await mails(admin, v.userId)).length, 1);
    },
  },

  // --- Resubmit -----------------------------------------------------------
  {
    name: 'resubmit after needs info runs the full checks again, then goes back to review and clears the list',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await review(as, ops, v.profileId, 'request_info', {
        message: 'Please send the ID photo again.',
        items: ['doc:government_id'],
      });
      await admin.query("delete from public.vendor_documents where vendor_profile_id = $1 and kind = 'government_id'", [v.profileId]);

      await assert.rejects(submit(as, v.userId), /incomplete:.*doc:government_id/);
      let row = (await admin.query('select status::text as status, review_items from public.vendor_profiles where id = $1', [v.profileId])).rows[0];
      assert.equal(row.status, 'needs_info', 'a failed resubmit changes nothing');
      assert.deepEqual(row.review_items, ['doc:government_id']);
      assert.deepEqual(await kinds(admin, v.userId), ['submitted', 'needs_info']);

      await addDocument(admin, v.profileId, v.userId, 'government_id');
      await submit(as, v.userId);
      row = (
        await admin.query(
          'select status::text as status, review_items, review_reason from public.vendor_profiles where id = $1',
          [v.profileId],
        )
      ).rows[0];
      assert.equal(row.status, 'pending_review');
      assert.deepEqual(row.review_items, []);
      assert.equal(row.review_reason, null);
      assert.deepEqual(await kinds(admin, v.userId), ['submitted', 'needs_info', 'submitted']);
    },
  },
  {
    name: 'a rejected vendor can apply again, and a vendor who is in review or suspended cannot submit',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await assert.rejects(submit(as, v.userId), /already_submitted/);
      await review(as, ops, v.profileId, 'reject', { reason: 'Photo unclear', message: 'The photo was unclear.' });
      await submit(as, v.userId);
      assert.deepEqual(await kinds(admin, v.userId), ['submitted', 'rejected', 'submitted']);

      const s = await queued(ctx);
      await tickAll(as, ops, s.profileId);
      await review(as, ops, s.profileId, 'approve');
      await review(as, ops, s.profileId, 'suspend', { reason: 'Fraud report', message: 'Under investigation.' });
      await assert.rejects(submit(as, s.userId), /already_submitted/);
    },
  },

  // --- No vendor can change their own status -------------------------------
  {
    name: 'a vendor cannot change their own status, level or admin note, and so cannot make a notification',
    async run(ctx) {
      const { admin, as } = ctx;
      const v = await queued(ctx);
      for (const sql of [
        "update public.vendor_profiles set status = 'approved' where id = $1",
        "update public.vendor_profiles set verification_tiers = array['phone','id']::public.vendor_verification_tier[] where id = $1",
        "update public.vendor_profiles set review_reason = 'Looks fine' where id = $1",
        "update public.vendor_profiles set review_items = array['doc:government_id'] where id = $1",
      ]) {
        await assert.rejects(run(as, v, sql, [v.profileId]), /vendor_profile_locked/, sql);
      }
      const { rows } = await admin.query('select status::text as status from public.vendor_profiles where id = $1', [v.profileId]);
      assert.equal(rows[0].status, 'pending_review');
      assert.deepEqual(await kinds(admin, v.userId), ['submitted']);
    },
  },

  // --- In-app notifications: who can read and write -------------------------
  {
    name: 'a vendor reads only their own notifications and can mark them read',
    async run(ctx) {
      const { admin, as, stranger } = ctx;
      const v = await queued(ctx);
      const mine = await run(as, v, "select id from public.notifications where event_type = 'vendor_status'");
      assert.equal(mine.rows.length, 1);
      const theirs = await run(as, stranger, "select id from public.notifications where event_type = 'vendor_status'");
      assert.equal(theirs.rows.length, 0, 'another signed-in person sees none of them');

      const [note] = await notes(admin, v.userId);
      const marked = await run(as, v, 'update public.notifications set read_at = now() where id = $1', [note.id]);
      assert.equal(marked.rowCount, 1);
      const other = await run(as, stranger, 'update public.notifications set read_at = now() where id = $1', [note.id]);
      assert.equal(other.rowCount, 0, 'nobody else can mark it read');
    },
  },
  {
    name: 'a vendor cannot write, reword or delete notifications',
    async run(ctx) {
      const { admin, as } = ctx;
      const v = await queued(ctx);
      const [note] = await notes(admin, v.userId);
      await assert.rejects(
        run(as, v, "insert into public.notifications (user_id, event_type, title, body) values ($1, 'vendor_status', 'You are approved', 'x')", [v.userId]),
        DENIED,
      );
      await assert.rejects(run(as, v, "update public.notifications set title = 'You are approved' where id = $1", [note.id]), DENIED);
      await assert.rejects(run(as, v, 'delete from public.notifications where id = $1', [note.id]), DENIED);
      assert.equal((await notes(admin, v.userId)).length, 1);
    },
  },
  {
    name: 'the demo user rules from before still hold: anon reaches demo-buyer rows only',
    async run({ admin, as }) {
      await as({ role: 'anon' }, (c) =>
        c.query("insert into public.notifications (user_id, event_type, title, body) values ('demo-buyer', 'tip', 't', 'b')"),
      );
      await assert.rejects(
        as({ role: 'anon' }, (c) =>
          c.query("insert into public.notifications (user_id, event_type, title, body) values ('someone-else', 'tip', 't', 'b')"),
        ),
        DENIED,
      );
      await admin.query("delete from public.notifications where user_id = 'demo-buyer' and event_type = 'tip'");
    },
  },

  // --- The email switch ------------------------------------------------------
  {
    name: 'the email switch starts off',
    async run({ admin }) {
      // This is the row the migration seeded. No earlier test changes it.
      const { rows } = await admin.query("select value from public.app_settings where key = 'notifications.vendor_status_email'");
      assert.deepEqual(rows[0].value, { enabled: false });
    },
  },
  {
    name: 'only a super admin can change the email switch, and every change is written down',
    async run(ctx) {
      const { admin, as, superAdmin, ops, support, readOnly, stranger } = ctx;
      const set = (who, key, value) =>
        run(as, who, 'select public.set_notification_setting($1, $2::jsonb)', [key, JSON.stringify(value)]);
      for (const who of [ops, support, readOnly, stranger]) {
        await assert.rejects(set(who, 'notifications.vendor_status_email', { enabled: true }), /not_authorised/);
      }
      await assert.rejects(set(superAdmin, 'notifications.other', { enabled: true }), /unknown_setting/);
      await assert.rejects(set(superAdmin, 'notifications.vendor_status_email', { enabled: 'yes' }), /invalid_value/);
      await assert.rejects(set(superAdmin, 'notifications.vendor_status_email', null), /invalid_value/);

      await set(superAdmin, 'notifications.vendor_status_email', { enabled: true, extra: 'ignored' });
      const { rows } = await admin.query("select value from public.app_settings where key = 'notifications.vendor_status_email'");
      assert.deepEqual(rows[0].value, { enabled: true }, 'only the enabled flag is stored');
      const audit = await admin.query(
        "select actor, payload from public.audit_log where action = 'notification_setting_changed' order by created_at desc limit 1",
      );
      assert.equal(audit.rows[0].actor, superAdmin.userId);
      assert.deepEqual(audit.rows[0].payload, { key: 'notifications.vendor_status_email', value: { enabled: true } });
      await emailSwitch(admin, false);
    },
  },

  // --- The email queue: who may call what ------------------------------------
  {
    name: 'the email queue and its two functions are for the service only',
    async run(ctx) {
      const { as, ops, superAdmin } = ctx;
      const { id } = await oneWaitingEmail(ctx);
      for (const who of [ops, superAdmin]) {
        await assert.rejects(run(as, who, 'select * from public.vendor_status_emails'), DENIED);
        await assert.rejects(run(as, who, 'select * from public.claim_vendor_status_emails(5)'), DENIED);
        await assert.rejects(run(as, who, "select public.finish_vendor_status_email($1, 'sent')", [id]), DENIED);
      }
      await assert.rejects(as({ role: 'anon' }, (c) => c.query('select * from public.claim_vendor_status_emails(5)')), DENIED);
      await assert.rejects(as({ role: 'anon' }, (c) => c.query("select public.finish_vendor_status_email($1, 'sent')", [id])), DENIED);
    },
  },
  {
    name: 'claim: gives the address, whether it is verified, the saved choices and the switch, and leases the row',
    async run(ctx) {
      const { admin, as } = ctx;
      await emailSwitch(admin, true);
      const { v, id } = await oneWaitingEmail(ctx);
      const rows = await claim(as);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].outbox_id, id);
      assert.equal(rows[0].user_id, v.userId);
      assert.equal(rows[0].kind, 'submitted');
      assert.equal(rows[0].title, 'We are checking your details');
      assert.equal(rows[0].url, '/vendor/');
      assert.equal(rows[0].email, `${v.userId}@verify.test`);
      assert.equal(rows[0].email_verified, false, 'not verified until the address is confirmed');
      assert.equal(rows[0].email_enabled, true);
      assert.deepEqual(rows[0].preferences, { channels_by_event: null, quiet_hours: null });
      assert.equal((await claim(as)).length, 0, 'a second run cannot take the same email');

      await admin.query('update auth.users set email_confirmed_at = now() where id = $1', [v.userId]);
      await admin.query("update public.vendor_status_emails set claimed_at = now() - interval '6 minutes' where id = $1", [id]);
      const again = await claim(as);
      assert.equal(again.length, 1, 'a lease that ran out can be taken again');
      assert.equal(again[0].email_verified, true);
    },
  },
  {
    name: 'claim: shows the vendor’s saved notification choices',
    async run(ctx) {
      const { admin, as } = ctx;
      const { v } = await oneWaitingEmail(ctx);
      await admin.query(
        `insert into public.notification_preferences (user_id, channels_by_event, quiet_hours)
         values ($1, '{"vendor_status":["in_app"]}'::jsonb, '{"startHour":22,"endHour":6}'::jsonb)`,
        [v.userId],
      );
      const [row] = await claim(as);
      assert.deepEqual(row.preferences, {
        channels_by_event: { vendor_status: ['in_app'] },
        quiet_hours: { startHour: 22, endHour: 6 },
      });
    },
  },
  {
    name: 'claim: a limit below 1 or above 50 is held to that range',
    async run(ctx) {
      const { admin, as } = ctx;
      await clearQueue(admin);
      for (let i = 0; i < 3; i += 1) await queued(ctx);
      assert.equal((await claim(as, 0)).length, 1);
      assert.equal((await claim(as, 1000)).length, 2);
    },
  },

  // --- finish ------------------------------------------------------------
  {
    name: 'finish: sent and skipped close the row with a plain code',
    async run(ctx) {
      const { admin, as } = ctx;
      const sent = await oneWaitingEmail(ctx);
      await claim(as);
      await finish(as, sent.id, 'sent', 'sent_resend');
      const a = await mailRow(admin, sent.id);
      assert.equal(a.status, 'sent');
      assert.equal(a.attempts, 1);
      assert.equal(a.last_note, 'sent_resend');
      assert.ok(a.finished_at);

      const skipped = await oneWaitingEmail(ctx);
      await claim(as);
      await finish(as, skipped.id, 'skipped', 'switched_off');
      const b = await mailRow(admin, skipped.id);
      assert.equal(b.status, 'skipped');
      assert.equal(b.attempts, 0);
      assert.equal(b.last_note, 'switched_off');
    },
  },
  {
    name: 'finish: a note must be a plain code, a result must be a known word, and a closed row is left alone',
    async run(ctx) {
      const { admin, as } = ctx;
      const { id } = await oneWaitingEmail(ctx);
      await assert.rejects(finish(as, id, 'sent', 'a@b.com'), /invalid_note/);
      await assert.rejects(finish(as, id, 'sent', 'Has Spaces'), /invalid_note/);
      await assert.rejects(finish(as, id, 'launched'), /invalid_result/);
      await finish(as, id, 'sent', 'sent_resend');
      await finish(as, id, 'failed', 'resend_http_500');
      const row = await mailRow(admin, id);
      assert.equal(row.status, 'sent', 'a finished email is not reopened');
      assert.equal(row.attempts, 1);
    },
  },
  {
    name: 'finish: hold waits for quiet hours to end and is not a failed attempt',
    async run(ctx) {
      const { admin, as } = ctx;
      const { id } = await oneWaitingEmail(ctx);
      await claim(as);
      await finish(as, id, 'hold', 'quiet_hours', 90);
      const row = await mailRow(admin, id);
      assert.equal(row.status, 'pending');
      assert.equal(row.attempts, 0);
      assert.equal(row.claimed_at, null);
      assert.equal(row.last_note, 'quiet_hours');
      const minutes = (await admin.query('select (extract(epoch from (not_before - now())) / 60)::float8 as m from public.vendor_status_emails where id = $1', [id])).rows[0].m;
      assert.ok(minutes > 85 && minutes <= 90, `held for about 90 minutes, got ${minutes}`);
      assert.equal((await claim(as)).length, 0, 'not picked up while held');
      await admin.query("update public.vendor_status_emails set not_before = now() - interval '1 minute' where id = $1", [id]);
      assert.equal((await claim(as)).length, 1, 'picked up once the hold ends');
    },
  },
  {
    name: 'finish: a failure retries later, and the fifth failure gives up',
    async run(ctx) {
      const { admin, as } = ctx;
      const { id } = await oneWaitingEmail(ctx);
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const rows = await claim(as);
        assert.equal(rows.length, 1, `attempt ${attempt} can be claimed`);
        await finish(as, id, 'failed', 'resend_http_500');
        const row = await mailRow(admin, id);
        assert.equal(row.attempts, attempt);
        if (attempt < 5) {
          assert.equal(row.status, 'pending');
          assert.equal(row.finished_at, null);
          const minutes = (await admin.query('select (extract(epoch from (not_before - now())) / 60)::float8 as m from public.vendor_status_emails where id = $1', [id])).rows[0].m;
          assert.ok(minutes > 2 * attempt - 1 && minutes <= 2 * attempt, `waits ${2 * attempt} minutes, got ${minutes}`);
          await admin.query("update public.vendor_status_emails set not_before = null where id = $1", [id]);
        } else {
          assert.equal(row.status, 'failed');
          assert.ok(row.finished_at);
        }
      }
      assert.equal((await claim(as)).length, 0);
    },
  },

  // --- The minute-by-minute wake-up ------------------------------------------
  {
    name: 'the wake-up runs every minute, and calls the function only when an email is waiting',
    async run({ admin }) {
      const job = await admin.query("select 1 from cron.job where jobname = 'askalert-vendor-status-email-every-minute'");
      assert.equal(job.rowCount, 1, 'the job is scheduled');

      await admin.query('drop table if exists public.verify_net_calls');
      await admin.query('create table public.verify_net_calls (url text, headers jsonb, body jsonb)');
      await admin.query(`
        create or replace function net.http_post(
          url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
          headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000
        ) returns bigint language plpgsql as $f$
        begin
          insert into public.verify_net_calls values (url, headers, body);
          return 1;
        end $f$`);
      await admin.query(
        `insert into public.app_runtime_config (key, value) values
           ('functions_base_url', 'https://project.functions.test/functions/v1/'),
           ('functions_auth_bearer', 'bearer-not-real'),
           ('cron_shared_secret', 'cron-not-real')
         on conflict (key) do update set value = excluded.value`,
      );

      const calls = async () => (await admin.query('select * from public.verify_net_calls')).rows;
      await clearQueue(admin);
      await admin.query('select public.invoke_vendor_status_email_cron()');
      assert.equal((await calls()).length, 0, 'nothing waiting, so no call');

      await admin.query("insert into public.notifications (user_id, event_type, title, body) values ('x', 'vendor_status', 't', 'b')");
      const notification = (await admin.query("select id from public.notifications where user_id = 'x'")).rows[0].id;
      await admin.query("insert into public.vendor_status_emails (notification_id, user_id, kind) values ($1, $2, 'approved')", [notification, randomUUID()]);
      await admin.query('select public.invoke_vendor_status_email_cron()');
      const made = await calls();
      assert.equal(made.length, 1, 'one email waiting, so one call');
      assert.equal(made[0].url, 'https://project.functions.test/functions/v1/send-vendor-status-email');
      assert.equal(made[0].headers['x-askalert-cron-secret'], 'cron-not-real');
      assert.equal(made[0].headers.authorization, 'Bearer bearer-not-real');

      await admin.query("update public.vendor_status_emails set claimed_at = now() where notification_id = $1", [notification]);
      await admin.query('select public.invoke_vendor_status_email_cron()');
      assert.equal((await calls()).length, 1, 'a leased email does not wake the function again');
      await admin.query("delete from public.notifications where user_id = 'x'");
    },
  },
  {
    name: 'only the service can start the wake-up by hand',
    async run({ as, ops }) {
      await assert.rejects(run(as, ops, 'select public.invoke_vendor_status_email_cron()'), DENIED);
      await assert.rejects(as({ role: 'anon' }, (c) => c.query('select public.invoke_vendor_status_email_cron()')), DENIED);
    },
  },

  // --- Nothing leaks --------------------------------------------------------
  {
    name: 'the queue holds ids and plain codes only, never an address, a name or the admin message',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await review(as, ops, v.profileId, 'request_info', {
        message: 'Please resend your passport photo.',
        items: ['doc:passport_photo'],
      });
      const { rows } = await admin.query('select * from public.vendor_status_emails where user_id = $1', [v.userId]);
      const text = JSON.stringify(rows);
      assert.ok(!text.includes('verify.test'));
      assert.ok(!text.includes('passport'));
      assert.ok(!text.includes('Test Vendor'));
    },
  },
];