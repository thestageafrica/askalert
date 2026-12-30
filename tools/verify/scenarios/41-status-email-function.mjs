import assert from 'node:assert/strict';
import { createAdmin, queued, review } from '../helpers.mjs';
import { CRON_SECRET, startStatusEmailHarness } from '../status-email-harness.mjs';

export const title =
  'Edge Function send-vendor-status-email: the real file under Deno, the real database, a fake Resend';

export async function setup(ctx) {
  const support = await createAdmin(ctx.admin, 'admin_support');
  // The runner hands teardown only what setup returns, so the connection goes back too.
  return { admin: ctx.admin, mail: await startStatusEmailHarness(ctx), support };
}

export async function teardown({ admin, mail }) {
  await mail?.stop();
  await admin.query(
    `insert into public.app_settings (key, value)
     values ('notifications.vendor_status_email', '{"enabled": false}'::jsonb)
     on conflict (key) do update set value = excluded.value`,
  );
}

const lagosHour = () =>
  Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Lagos' }).format(new Date()));

/** Quiet hours that are never on. */
const NEVER_QUIET = { startHour: 0, endHour: 0 };

/**
 * One fresh vendor with a "submitted" email waiting, and nothing else in the queue.
 * By default the switch is on, the address is verified and quiet hours are never on,
 * so a test does not depend on the time of day.
 */
async function arrange(ctx, options = {}) {
  const { admin, mail } = ctx;
  const { enabled = true, verified = true, channels = {}, quiet = NEVER_QUIET } = options;
  await admin.query("update public.vendor_status_emails set status = 'skipped', finished_at = now() where status = 'pending'");
  mail.resend.reset();
  await admin.query(
    `insert into public.app_settings (key, value)
     values ('notifications.vendor_status_email', jsonb_build_object('enabled', $1::boolean))
     on conflict (key) do update set value = excluded.value`,
    [enabled],
  );
  const v = await queued(ctx);
  if (verified) {
    await admin.query('update auth.users set email_confirmed_at = now() where id = $1', [v.userId]);
  }
  await admin.query(
    `insert into public.notification_preferences (user_id, channels_by_event, quiet_hours)
     values ($1, $2::jsonb, $3::jsonb)`,
    [v.userId, JSON.stringify(channels), JSON.stringify(quiet)],
  );
  return v;
}

const mailRows = async (admin, userId) =>
  (await admin.query('select * from public.vendor_status_emails where user_id = $1 order by created_at, id', [userId]))
    .rows;

export const tests = [
  // --- Who may call it ---------------------------------------------------------
  {
    name: 'only a POST with the right cron secret gets in, and a refused call touches nothing',
    async run(ctx) {
      const { mail } = ctx;
      await arrange(ctx);
      const before = mail.supabase.calls.length;
      assert.equal((await mail.run({ method: 'GET' })).status, 405);
      assert.equal((await mail.run({ secret: null })).status, 401);
      assert.equal((await mail.run({ secret: 'not-the-secret' })).status, 401);
      assert.equal((await mail.run({ secret: null, headers: { authorization: 'Bearer wrong' } })).status, 401);
      assert.equal(mail.supabase.calls.length, before, 'no database call was made');
      assert.equal(mail.resend.requests.length, 0, 'no email was sent');
    },
  },
  {
    name: 'the secret can also arrive as the bearer, and an empty queue is a quiet success',
    async run(ctx) {
      const { admin, mail } = ctx;
      await admin.query("update public.vendor_status_emails set status = 'skipped', finished_at = now() where status = 'pending'");
      const res = await mail.run({ secret: null, headers: { authorization: `Bearer ${CRON_SECRET}` } });
      assert.equal(res.status, 200);
      assert.deepEqual(res.json, { ok: true, sent: 0, skipped: 0, held: 0, failed: 0 });
    },
  },

  // --- The router's rules ---------------------------------------------------------
  {
    name: 'switch off: nothing is sent and the row is closed as switched_off',
    async run(ctx) {
      const { admin, mail } = ctx;
      const v = await arrange(ctx, { enabled: false });
      const res = await mail.run();
      assert.equal(res.json.skipped, 1);
      assert.equal(mail.resend.requests.length, 0);
      const [row] = await mailRows(admin, v.userId);
      assert.equal(row.status, 'skipped');
      assert.equal(row.last_note, 'switched_off');
    },
  },
  {
    name: 'an address that is not verified gets nothing',
    async run(ctx) {
      const { admin, mail } = ctx;
      const v = await arrange(ctx, { verified: false });
      await mail.run();
      assert.equal(mail.resend.requests.length, 0);
      const [row] = await mailRows(admin, v.userId);
      assert.equal(row.status, 'skipped');
      assert.equal(row.last_note, 'email_not_verified');
    },
  },
  {
    name: 'a vendor who chose in-app only gets no email',
    async run(ctx) {
      const { admin, mail } = ctx;
      const v = await arrange(ctx, { channels: { vendor_status: ['in_app'] } });
      await mail.run();
      assert.equal(mail.resend.requests.length, 0);
      const [row] = await mailRows(admin, v.userId);
      assert.equal(row.status, 'skipped');
      assert.equal(row.last_note, 'not_in_preferences');
    },
  },
  {
    name: 'quiet hours: held until they end, not sent, not counted as a failure, and not picked up again early',
    async run(ctx) {
      const { admin, mail } = ctx;
      const start = lagosHour();
      const v = await arrange(ctx, { quiet: { startHour: start, endHour: (start + 2) % 24 } });
      const res = await mail.run();
      assert.equal(res.json.held, 1);
      assert.equal(mail.resend.requests.length, 0);
      const [row] = await mailRows(admin, v.userId);
      assert.equal(row.status, 'pending');
      assert.equal(row.attempts, 0);
      assert.equal(row.last_note, 'quiet_hours');
      const { rows } = await admin.query(
        'select (extract(epoch from (not_before - now())) / 60)::float8 as m from public.vendor_status_emails where id = $1',
        [row.id],
      );
      assert.ok(rows[0].m > 0 && rows[0].m <= 121, `held for up to two hours, got ${rows[0].m}`);
      const again = await mail.run();
      assert.deepEqual(again.json, { ok: true, sent: 0, skipped: 0, held: 0, failed: 0 });
    },
  },

  // --- Sending, with the auth-email layout ---------------------------------------
  {
    name: 'a verified vendor gets the email, built with the auth-email layout and sent once with a fixed key',
    async run(ctx) {
      const { admin, mail } = ctx;
      const v = await arrange(ctx);
      const res = await mail.run();
      assert.equal(res.json.sent, 1);
      assert.equal(mail.resend.requests.length, 1);
      const sent = mail.resend.requests[0];
      const [row] = await mailRows(admin, v.userId);
      assert.equal(sent.authorised, true);
      assert.equal(sent.idempotencyKey, `vendor_status:${row.id}`);
      assert.deepEqual(sent.body.to, [`${v.userId}@verify.test`]);
      assert.equal(sent.body.from, 'AskAlert <notify@verify.test>');
      assert.equal(sent.body.reply_to, 'support@verify.test');
      assert.ok(sent.body.html.includes('Manage notifications'), 'footer link to notification settings');
      assert.ok(sent.body.html.includes('/vendor/notifications/'));
      assert.ok(sent.body.html.includes('<!--askalert-email:v1-->'), 'built by the shared layout');
      assert.equal(sent.body.subject, 'We are checking your AskAlert profile');
      // The auth layout: navy header, orange pill button with navy text, text version too.
      assert.ok(sent.body.html.includes('#0a0f33'), 'navy header');
      assert.ok(sent.body.html.includes('bgcolor="#ff7500"'), 'orange button');
      assert.ok(sent.body.html.includes('#0f1545'), 'navy text on the button');
      assert.ok(sent.body.html.includes('See your status'));
      assert.ok(sent.body.html.includes('We are checking your details'));
      // Since 4f41db9 the button opens the page for this result, not the notice's stored link.
      assert.ok(sent.body.html.includes('href="https://www.askalert.com/vendor/onboarding/"'));
      assert.ok(sent.body.text.includes('https://www.askalert.com/vendor/onboarding/'));
      assert.equal(row.status, 'sent');
      assert.equal(row.attempts, 1);
      assert.equal(row.last_note, 'sent_resend');

      const second = await mail.run();
      assert.equal(second.json.sent, 0, 'a sent email is never sent twice');
      assert.equal(mail.resend.requests.length, 1);
    },
  },
  {
    name: 'two runs at the same moment send one email, not two',
    async run(ctx) {
      const { mail } = ctx;
      await arrange(ctx);
      const [a, b] = await Promise.all([mail.run(), mail.run()]);
      assert.equal(a.json.sent + b.json.sent, 1, JSON.stringify([a, b]));
      assert.equal(mail.resend.requests.length, 1);
    },
  },
  {
    name: 'needs info: the button says Fix this and goes to the page that shows the steps. The admin message is not in the email',
    async run(ctx) {
      const { mail, as, support } = ctx;
      const v = await arrange(ctx);
      await review(as, support, v.profileId, 'request_info', {
        message: 'SECRET-ADMIN-NOTE about your passport',
        items: ['doc:government_id'],
      });
      const res = await mail.run();
      assert.equal(res.json.sent, 2, 'the submit email and the needs-info email');
      const needsInfo = mail.resend.requests.find((r) => r.body.subject === 'We need a bit more from you');
      assert.ok(needsInfo, 'the needs-info email went out');
      assert.ok(needsInfo.body.html.includes('Fix this'));
      assert.ok(needsInfo.body.html.includes('href="https://www.askalert.com/vendor/onboarding/"'));
      for (const r of mail.resend.requests) {
        assert.ok(!r.body.html.includes('SECRET-ADMIN-NOTE'));
        assert.ok(!r.body.text.includes('SECRET-ADMIN-NOTE'));
      }
    },
  },
  {
    name: 'a link that is not a vendor page is never followed',
    async run(ctx) {
      const { admin, mail } = ctx;
      const v = await arrange(ctx);
      await admin.query("update public.notifications set url = 'https://evil.test/steal' where user_id = $1", [v.userId]);
      await mail.run();
      assert.equal(mail.resend.requests.length, 1);
      assert.ok(!mail.resend.requests[0].body.html.includes('evil.test'));
      assert.ok(mail.resend.requests[0].body.html.includes('href="https://www.askalert.com/vendor/onboarding/"'));
    },
  },

  // --- When sending fails --------------------------------------------------------------
  {
    name: 'a provider error is counted, written as a plain code, and retried later, not at once',
    async run(ctx) {
      const { admin, mail } = ctx;
      const v = await arrange(ctx);
      mail.resend.failNext(500);
      const res = await mail.run();
      assert.equal(res.json.failed, 1);
      let [row] = await mailRows(admin, v.userId);
      assert.equal(row.status, 'pending');
      assert.equal(row.attempts, 1);
      assert.equal(row.last_note, 'resend_http_500');
      assert.equal(row.finished_at, null);

      const early = await mail.run();
      assert.equal(early.json.sent + early.json.failed, 0, 'not retried before its time');
      assert.equal(mail.resend.requests.length, 1);

      await admin.query('update public.vendor_status_emails set not_before = null where id = $1', [row.id]);
      const later = await mail.run();
      assert.equal(later.json.sent, 1);
      [row] = await mailRows(admin, v.userId);
      assert.equal(row.status, 'sent');
      assert.equal(row.attempts, 2);
      assert.equal(mail.resend.requests[1].idempotencyKey, mail.resend.requests[0].idempotencyKey, 'a retry reuses the key');
    },
  },
  {
    name: 'five failures in a row give up',
    async run(ctx) {
      const { admin, mail } = ctx;
      const v = await arrange(ctx);
      mail.resend.failNext(500, 500, 500, 500, 500);
      for (let i = 0; i < 5; i += 1) {
        await mail.run();
        await admin.query('update public.vendor_status_emails set not_before = null where user_id = $1', [v.userId]);
      }
      const [row] = await mailRows(admin, v.userId);
      assert.equal(row.status, 'failed');
      assert.equal(row.attempts, 5);
      assert.equal(mail.resend.requests.length, 5);
      assert.equal((await mail.run()).json.failed, 0);
    },
  },

  // --- What it writes down --------------------------------------------------------------
  {
    name: 'the logs hold counts and codes only: no address, title, link or key',
    async run(ctx) {
      const { mail } = ctx;
      const logs = mail.logs();
      assert.ok(logs.includes('vendor_status_email_run'));
      assert.ok(!logs.includes('@verify.test'));
      assert.ok(!logs.includes('askalert.com/vendor'));
      assert.ok(!logs.includes('We are checking'));
      assert.ok(!logs.includes('resend-test-key-not-real'));
      assert.ok(!logs.includes(CRON_SECRET));
    },
  },
];
