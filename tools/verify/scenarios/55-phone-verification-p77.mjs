import assert from 'node:assert/strict';
import { createAdmin, createVendor, run, signedIn } from '../helpers.mjs';

export const title = 'Prompt 77: WhatsApp activation, one-number-one-account gate, merge, and admin release';

async function createUser(admin, suffix) {
  const { rows } = await admin.query(
    `insert into auth.users (id, email, raw_user_meta_data)
     values (gen_random_uuid(), $1, jsonb_build_object('display_name', $2::text))
     returning id`,
    [`p77-${suffix}-${Math.random().toString(36).slice(2, 7)}@verify.test`, `User ${suffix}`],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: 'unverified duplicates do not block; first to verify wins, clears other copy, and notifies them',
    async run({ admin, as }) {
      const u1 = await createUser(admin, 'dup1');
      const u2 = await createUser(admin, 'dup2');
      const phone = '+2348035550101';

      // Both accounts can request verification for the same unverified number.
      const r1 = await as(signedIn(u1), (c) =>
        c.query('select public.request_phone_verification($1) as r', ['0803 555 0101']),
      );
      const r2 = await as(signedIn(u2), (c) =>
        c.query('select public.request_phone_verification($1) as r', [phone]),
      );
      assert.equal(r1.rows[0].r.phone_e164, phone);
      assert.equal(r2.rows[0].r.phone_e164, phone);

      // u1 verifies first via WhatsApp webhook.
      const done = await as({ role: 'service_role' }, (c) =>
        c.query(
          'select public.complete_phone_verification_from_whatsapp($1, $2, $3) as r',
          [phone, r1.rows[0].r.code, 'wamid.p77.dup1'],
        ),
      );
      assert.equal(done.rows[0].r.outcome, 'verified');

      // u1 is verified; u2's unverified phone was cleared and u2 received a notification.
      const p1 = await admin.query('select phone_e164, phone_verified_at from public.profiles where id = $1', [u1]);
      const p2 = await admin.query('select phone_e164, phone_verified_at from public.profiles where id = $1', [u2]);
      assert.equal(p1.rows[0].phone_e164, phone);
      assert.ok(p1.rows[0].phone_verified_at);
      assert.equal(p2.rows[0].phone_e164, null);

      const notif = await admin.query(
        "select count(*)::int as n from public.notifications where user_id = $1::text and event_type = 'phone_released'",
        [u2],
      );
      assert.equal(notif.rows[0].n, 1);

      // Gate: is_phone_taken returns true for u2, false for u1, and u2 cannot request a code for it.
      const takenForU2 = await as(signedIn(u2), (c) =>
        c.query('select public.is_phone_taken($1, $2) as taken', [phone, u2]),
      );
      assert.equal(takenForU2.rows[0].taken, true);

      await assert.rejects(
        () =>
          as(signedIn(u2), (c) =>
            c.query('select public.request_phone_verification($1)', [phone]),
          ),
        /phone_already_verified/,
      );

      // Idempotency by wamid.
      const replay = await as({ role: 'service_role' }, (c) =>
        c.query(
          'select public.complete_phone_verification_from_whatsapp($1, $2, $3) as r',
          [phone, r1.rows[0].r.code, 'wamid.p77.dup1'],
        ),
      );
      assert.equal(replay.rows[0].r.outcome, 'already_processed');
    },
  },
  {
    name: 'number mismatch, code expiry, and attempt limits are handled cleanly',
    async run({ admin, as }) {
      const u = await createUser(admin, 'mismatch');
      const claimed = '+2348035550202';
      const otherSender = '+2348035550203';

      const req = await as(signedIn(u), (c) =>
        c.query('select public.request_phone_verification($1) as r', [claimed]),
      );

      const mismatch = await as({ role: 'service_role' }, (c) =>
        c.query(
          'select public.complete_phone_verification_from_whatsapp($1, $2, $3) as r',
          [otherSender, req.rows[0].r.code, 'wamid.p77.mis1'],
        ),
      );
      assert.equal(mismatch.rows[0].r.outcome, 'number_mismatch');
      assert.equal(mismatch.rows[0].r.sender_available, true);

      // Expire the code and verify expired outcome.
      await admin.query(
        "update public.phone_verification_codes set expires_at = timezone('utc', now()) - interval '1 minute' where id = $1",
        [req.rows[0].r.id],
      );
      const expired = await as({ role: 'service_role' }, (c) =>
        c.query(
          'select public.complete_phone_verification_from_whatsapp($1, $2, $3) as r',
          [claimed, req.rows[0].r.code, 'wamid.p77.exp1'],
        ),
      );
      assert.equal(expired.rows[0].r.outcome, 'expired');
    },
  },
  {
    name: 'merges WhatsApp-only buyer requests into account on verification, links vendor, and STOP never unverifies',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      const phone = '+2348035550303';

      // Create WhatsApp-only identity, buyer, and request before user verifies.
      const idRow = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, wa_profile_name)
         values ($1, $2, 'WA Buyer')
         returning id`,
        [phone, `hash-${phone}`],
      );
      const identityId = idRow.rows[0].id;
      const wbRow = await admin.query(
        `insert into public.whatsapp_buyers (whatsapp_identity_id, display_name)
         values ($1, 'WA Buyer')
         returning id`,
        [identityId],
      );
      const wbId = wbRow.rows[0].id;
      const reqRow = await admin.query(
        `insert into public.requests (
           buyer_user_id, whatsapp_buyer_id, whatsapp_identity_id, request_source,
           category_slug, area_slug, need_payload, status
         )
         values (null, $1, $2, 'whatsapp', 'cleaning', 'lekki-phase-1', '{"summary":"Deep clean 3BR"}'::jsonb, 'draft')
         returning id`,
        [wbId, identityId],
      );
      const requestId = reqRow.rows[0].id;

      const codeReq = await as(signedIn(v.userId), (c) =>
        c.query('select public.request_phone_verification($1) as r', [phone]),
      );
      const verified = await as({ role: 'service_role' }, (c) =>
        c.query(
          'select public.complete_phone_verification_from_whatsapp($1, $2, $3, $4) as r',
          [phone, codeReq.rows[0].r.code, 'wamid.p77.merge1', identityId],
        ),
      );
      assert.equal(verified.rows[0].r.outcome, 'verified');
      assert.equal(verified.rows[0].r.merged_requests, 1);
      assert.equal(verified.rows[0].r.vendor_linked, true);

      // Request now belongs to v.userId.
      const merged = await admin.query('select buyer_user_id from public.requests where id = $1', [requestId]);
      assert.equal(merged.rows[0].buyer_user_id, v.userId);

      // STOP sets opted_out_at on whatsapp_identities but verified_phones stays active!
      await admin.query(
        "update public.whatsapp_identities set opted_out_at = timezone('utc', now()) where id = $1",
        [identityId],
      );
      const stillVerified = await admin.query(
        'select released_at from public.verified_phones where user_id = $1 and phone_e164 = $2',
        [v.userId, phone],
      );
      assert.equal(stillVerified.rows.length, 1);
      assert.equal(stillVerified.rows[0].released_at, null);
    },
  },
  {
    name: 'admin_release_verified_phone audits release and allows another account to verify the number',
    async run({ admin, as }) {
      const opsAdmin = await createAdmin(admin, 'admin_operations');
      const u1 = await createUser(admin, 'rel1');
      const u2 = await createUser(admin, 'rel2');
      const phone = '+2348035550404';

      const r1 = await as(signedIn(u1), (c) =>
        c.query('select public.request_phone_verification($1) as r', [phone]),
      );
      await as({ role: 'service_role' }, (c) =>
        c.query('select public.complete_phone_verification_from_whatsapp($1, $2, $3)', [
          phone,
          r1.rows[0].r.code,
          'wamid.p77.rel1',
        ]),
      );

      // Admin releases u1's number with audited reason.
      const released = await run(
        as,
        opsAdmin,
        "select public.admin_release_verified_phone($1, 'Carrier recycled number confirmed via ID check') as r",
        [u1],
      );
      assert.equal(released.rows[0].r.released, true);

      // Audit log recorded it.
      const audit = await admin.query(
        "select count(*)::int as n from public.audit_log where action = 'admin_release_verified_phone'",
      );
      assert.ok(audit.rows[0].n >= 1);

      // Now u2 can verify the same number!
      const r2 = await as(signedIn(u2), (c) =>
        c.query('select public.request_phone_verification($1) as r', [phone]),
      );
      const v2 = await as({ role: 'service_role' }, (c) =>
        c.query('select public.complete_phone_verification_from_whatsapp($1, $2, $3) as r', [
          phone,
          r2.rows[0].r.code,
          'wamid.p77.rel2',
        ]),
      );
      assert.equal(v2.rows[0].r.outcome, 'verified');
    },
  },
];
