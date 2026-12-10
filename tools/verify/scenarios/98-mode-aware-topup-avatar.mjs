/**
 * Scenario 98: mode-aware credit top-up + avatar upload RPC shape
 *
 * 1. create_payment_invoice credit_topup with p_mode=vendor stores meta.mode=vendor
 * 2. buyer mode top-up stays meta.mode=buyer
 * 3. vendor + buyer_starter rejected
 * 4. request_avatar_upload returns avatar_id + storage_path for buyer and vendor
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

const call = (as, userId, sql, params = []) =>
  as(signedIn(userId), (c) => c.query(sql, params));

export const title = 'Mode-aware credit top-up and avatar upload paths';

async function newUser(admin) {
  const uid = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@p98.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P98 User', $2) on conflict (id) do nothing`,
    [uid, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return uid;
}

export const tests = [
  {
    name: '1 vendor credit_topup stores meta.mode=vendor',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      const { rows } = await call(as, uid,
        `select public.create_payment_invoice('credit_topup', '{}'::jsonb, 'vendor') as r`,
      );
      const paymentId = rows[0].r.payment_id;
      assert.equal(rows[0].r.mode, 'vendor');

      const { rows: pay } = await admin.query(
        `select meta->>'mode' as mode, description from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(pay[0].mode, 'vendor');
      assert.match(String(pay[0].description), /Vendor/i);
    },
  },
  {
    name: '2 buyer credit_topup stores meta.mode=buyer',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      const { rows } = await call(as, uid,
        `select public.create_payment_invoice('credit_topup', '{}'::jsonb, 'buyer') as r`,
      );
      const { rows: pay } = await admin.query(
        `select meta->>'mode' as mode from public.payments where id = $1`,
        [rows[0].r.payment_id],
      );
      assert.equal(pay[0].mode, 'buyer');
    },
  },
  {
    name: '3 vendor mode cannot create buyer_starter',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      let raised = false;
      try {
        await call(as, uid,
          `select public.create_payment_invoice('buyer_starter', '{}'::jsonb, 'vendor') as r`,
        );
      } catch {
        raised = true;
      }
      assert.ok(raised, 'expected invalid_mode_for_purpose');
    },
  },
  {
    name: '4 request_avatar_upload returns path for buyer and vendor',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      for (const mode of ['buyer', 'vendor']) {
        const { rows } = await call(as, uid,
          `select public.request_avatar_upload($1) as r`,
          [mode],
        );
        const r = rows[0].r;
        assert.ok(r.avatar_id, `${mode}: avatar_id missing`);
        assert.ok(String(r.storage_path).startsWith(`${mode}/${uid}/`), `${mode}: bad path ${r.storage_path}`);
        assert.ok(String(r.storage_path).endsWith('.webp'), `${mode}: path should end with .webp`);
      }
    },
  },
  {
    name: '5 notify rewrites vendor deep links away from /app/',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      // Ensure a known template exists for the test event.
      await admin.query(`
        insert into public.notification_templates (event_key, title_tmpl, body_tmpl, deep_link, channels)
        values ('verify.mode_path', 'Title', 'Body', '/app/plan/', '["in_app"]'::jsonb)
        on conflict (event_key) do update
          set deep_link = excluded.deep_link
      `);

      const { rows: vendorRows } = await admin.query(
        `select public.notify(
           $1::text, 'vendor'::text, 'verify.mode_path'::text,
           '{}'::jsonb, '/app/plan/'::text, null::text, null::text, null::text
         ) as id`,
        [uid],
      );
      const { rows: vendorNotif } = await admin.query(
        `select mode, url from public.notifications where id = $1`,
        [vendorRows[0].id],
      );
      assert.equal(vendorNotif[0].mode, 'vendor');
      assert.equal(vendorNotif[0].url, '/vendor/plan/');

      const { rows: buyerRows } = await admin.query(
        `select public.notify(
           $1::text, 'buyer'::text, 'verify.mode_path'::text,
           '{}'::jsonb, '/app/plan/'::text, null::text, null::text, null::text
         ) as id`,
        [uid],
      );
      const { rows: buyerNotif } = await admin.query(
        `select mode, url from public.notifications where id = $1`,
        [buyerRows[0].id],
      );
      assert.equal(buyerNotif[0].mode, 'buyer');
      assert.equal(buyerNotif[0].url, '/app/plan/');
    },
  },
  {
    name: '6 complete_avatar_upload enqueues type=process_avatar',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      const { rows: req } = await call(as, uid,
        `select public.request_avatar_upload('buyer') as r`,
      );
      const avatarId = req[0].r.avatar_id;

      const { rows: done } = await call(as, uid,
        `select public.complete_avatar_upload($1::uuid) as status`,
        [avatarId],
      );
      assert.equal(done[0].status, 'pending_scan');

      const { rows: jobs } = await admin.query(
        `select message from pgmq.q
          where queue_name = 'askalert_jobs'
            and message->>'type' = 'process_avatar'
            and message->>'avatar_id' = $1
          order by msg_id desc
          limit 1`,
        [avatarId],
      );
      assert.ok(jobs[0], 'expected process_avatar job on queue');
      assert.equal(jobs[0].message.type, 'process_avatar');
      assert.equal(jobs[0].message.avatar_id, avatarId);
    },
  },
  {
    name: '7 service_role can select and update profile_avatars',
    async run({ admin }) {
      const { rows: grants } = await admin.query(`
        select privilege_type
          from information_schema.role_table_grants
         where table_schema = 'public'
           and table_name = 'profile_avatars'
           and grantee = 'service_role'
         order by privilege_type
      `);
      const privs = new Set(grants.map((g) => g.privilege_type));
      assert.ok(privs.has('SELECT'), 'service_role needs SELECT on profile_avatars');
      assert.ok(privs.has('UPDATE'), 'service_role needs UPDATE on profile_avatars');
    },
  },
  {
    name: '8 avatar_upload_quota reports next_allowed_at after 3 uploads',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      for (let i = 0; i < 3; i += 1) {
        await call(as, uid, `select public.request_avatar_upload('buyer') as r`);
      }
      const { rows } = await call(as, uid, `select public.avatar_upload_quota('buyer') as q`);
      assert.equal(rows[0].q.used, 3);
      assert.equal(rows[0].q.remaining, 0);
      assert.ok(rows[0].q.next_allowed_at, 'next_allowed_at required when blocked');

      let raised = false;
      try {
        await call(as, uid, `select public.request_avatar_upload('buyer') as r`);
      } catch (err) {
        raised = true;
        assert.match(String(err.message ?? err), /rate_limit_exceeded/);
      }
      assert.ok(raised, 'expected rate_limit_exceeded');
    },
  },
  {
    name: '9 needs_review creates admin_notifications row',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      const { rows: req } = await call(as, uid, `select public.request_avatar_upload('buyer') as r`);
      const avatarId = req[0].r.avatar_id;
      await admin.query(
        `update public.profile_avatars
            set status = 'needs_review', reason_code = 'ocr_contact_found'
          where id = $1`,
        [avatarId],
      );
      const { rows } = await admin.query(
        `select deep_link, dedupe_key, body from public.admin_notifications
          where dedupe_key = $1`,
        [`avatar_review:${avatarId}`],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].deep_link, '/avatars/');
      assert.match(String(rows[0].body), /Buyer mode/i);
    },
  },
  {
    name: '10a get_my_profile_avatar is mode-scoped',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      const { rows: buyerReq } = await call(as, uid, `select public.request_avatar_upload('buyer') as r`);
      const { rows: vendorReq } = await call(as, uid, `select public.request_avatar_upload('vendor') as r`);
      const buyerId = buyerReq[0].r.avatar_id;
      const vendorId = vendorReq[0].r.avatar_id;
      await admin.query(
        `update public.profile_avatars
            set status = 'approved',
                approved_url = 'https://example.test/buyer.webp',
                reviewed_at = now()
          where id = $1`,
        [buyerId],
      );
      await admin.query(
        `update public.profile_avatars
            set status = 'approved',
                approved_url = 'https://example.test/vendor.webp',
                reviewed_at = now()
          where id = $1`,
        [vendorId],
      );

      const { rows: buyer } = await call(as, uid, `select public.get_my_profile_avatar('buyer') as url`);
      const { rows: vendor } = await call(as, uid, `select public.get_my_profile_avatar('vendor') as url`);
      assert.equal(buyer[0].url, 'https://example.test/buyer.webp');
      assert.equal(vendor[0].url, 'https://example.test/vendor.webp');
    },
  },
  {
    name: '10 list_avatar_queue returns needs_review without ambiguous user_id',
    async run({ admin, as }) {
      const uid = await newUser(admin);
      // Make caller an admin so list_avatar_queue is allowed.
      await admin.query(
        `insert into public.user_roles (user_id, role, status)
         values ($1, 'admin_operations', 'active')
         on conflict do nothing`,
        [uid],
      );
      const { rows: req } = await call(as, uid, `select public.request_avatar_upload('buyer') as r`);
      const avatarId = req[0].r.avatar_id;
      await admin.query(
        `update public.profile_avatars set status = 'needs_review' where id = $1`,
        [avatarId],
      );

      const { rows } = await call(as, uid,
        `select * from public.list_avatar_queue('needs_review', 50)`,
      );
      assert.ok(rows.some((r) => r.id === avatarId), 'expected avatar in queue');

      const { rows: countRows } = await call(as, uid, `select public.avatar_queue_counts() as c`);
      assert.ok(countRows[0].c.needs_review >= 1);
    },
  },
];
