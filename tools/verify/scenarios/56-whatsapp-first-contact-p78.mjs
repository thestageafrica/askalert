import assert from 'node:assert/strict';
import { createAdmin, run, signedIn } from '../helpers.mjs';

export const title =
  'Prompt 78: WhatsApp first-contact claim tokens, vendor drafts, metering, and admin settings';

async function createUser(admin, suffix) {
  const { rows } = await admin.query(
    `insert into auth.users (id, email, raw_user_meta_data)
     values (gen_random_uuid(), $1, jsonb_build_object('display_name', $2::text))
     returning id`,
    [`p78-${suffix}-${Math.random().toString(36).slice(2, 7)}@verify.test`, `User ${suffix}`],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: 'claim token verifies phone, merges WhatsApp-only requests, rejects reuse, and handles expiry',
    async run({ admin, as }) {
      const u1 = await createUser(admin, 'claim1');
      const phone = '+2348036660101';

      const idRow = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, wa_profile_name, referral_code_attributed)
         values ($1, $2, 'New Buyer', 'PLUG78')
         returning id`,
        [phone, `hash-${phone}`],
      );
      const identityId = idRow.rows[0].id;
      const wbRow = await admin.query(
        `insert into public.whatsapp_buyers (whatsapp_identity_id, display_name)
         values ($1, 'New Buyer')
         returning id`,
        [identityId],
      );
      const wbId = wbRow.rows[0].id;

      const reqRow = await admin.query(
        `insert into public.requests (
           buyer_user_id, whatsapp_buyer_id, whatsapp_identity_id, request_source,
           category_slug, area_slug, need_payload, status
         )
         values (null, $1, $2, 'whatsapp', 'plumbing', 'lekki-phase-1', '{"summary":"Fix tap"}'::jsonb, 'draft')
         returning id`,
        [wbId, identityId],
      );
      const requestId = reqRow.rows[0].id;

      // Issue claim token via service_role.
      const created = await as({ role: 'service_role' }, (c) =>
        c.query("select public.create_whatsapp_claim_token($1, 'buyer_claim', null) as r", [
          identityId,
        ]),
      );
      const token = created.rows[0].r.token;
      assert.ok(token && token.length >= 32);

      // Anon can inspect the token and gets masked phone only.
      const inspected = await as({ role: 'anon' }, (c) =>
        c.query('select public.inspect_whatsapp_claim_token($1) as r', [token]),
      );
      assert.equal(inspected.rows[0].r.valid, true);
      assert.equal(inspected.rows[0].r.status, 'valid');
      assert.ok(String(inspected.rows[0].r.masked_phone).includes('0101'));

      // Authenticated user redeems the claim token.
      const redeemed = await as(signedIn(u1), (c) =>
        c.query('select public.redeem_whatsapp_claim_token($1) as r', [token]),
      );
      assert.equal(redeemed.rows[0].r.ok, true);
      assert.equal(redeemed.rows[0].r.merged_requests, 1);

      // Phone is now verified and request belongs to u1.
      const prof = await admin.query(
        'select phone_e164, phone_verified_at from public.profiles where id = $1',
        [u1],
      );
      assert.equal(prof.rows[0].phone_e164, phone);
      assert.ok(prof.rows[0].phone_verified_at);

      const reqAfter = await admin.query(
        'select buyer_user_id from public.requests where id = $1',
        [requestId],
      );
      assert.equal(reqAfter.rows[0].buyer_user_id, u1);

      // Reusing the token is rejected.
      const reuse = await as(signedIn(u1), (c) =>
        c.query('select public.redeem_whatsapp_claim_token($1) as r', [token]),
      );
      assert.equal(reuse.rows[0].r.ok, false);
      assert.equal(reuse.rows[0].r.error, 'used');

      // Expired token is rejected.
      const expCreated = await as({ role: 'service_role' }, (c) =>
        c.query("select public.create_whatsapp_claim_token($1, 'buyer_claim', null) as r", [
          identityId,
        ]),
      );
      await admin.query(
        "update public.whatsapp_claim_tokens set expires_at = timezone('utc', now()) - interval '1 minute' where id = $1",
        [expCreated.rows[0].r.id],
      );
      const expCheck = await as(signedIn(u1), (c) =>
        c.query('select public.redeem_whatsapp_claim_token($1) as r', [expCreated.rows[0].r.token]),
      );
      assert.equal(expCheck.rows[0].r.ok, false);
      assert.equal(expCheck.rows[0].r.error, 'expired');
    },
  },
  {
    name: 'claim token enforces Prompt 77 gate when number is already verified by another account',
    async run({ admin, as }) {
      const owner = await createUser(admin, 'owner');
      const other = await createUser(admin, 'other');
      const phone = '+2348036660202';

      // Owner already verified this phone.
      await admin.query(
        "insert into public.verified_phones (phone_e164, user_id, method) values ($1, $2, 'whatsapp_code')",
        [phone, owner],
      );

      const idRow = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash)
         values ($1, $2)
         returning id`,
        [phone, `hash-${phone}`],
      );

      const tokRow = await as({ role: 'service_role' }, (c) =>
        c.query("select public.create_whatsapp_claim_token($1, 'buyer_claim', null) as r", [
          idRow.rows[0].id,
        ]),
      );

      const blocked = await as(signedIn(other), (c) =>
        c.query('select public.redeem_whatsapp_claim_token($1) as r', [tokRow.rows[0].r.token]),
      );
      assert.equal(blocked.rows[0].r.ok, false);
      assert.equal(blocked.rows[0].r.error, 'already_verified_elsewhere');
    },
  },
  {
    name: 'admin can update WhatsApp first-contact allowance and texts with audit trail; non-admin blocked',
    async run({ admin, as }) {
      const opsAdmin = await createAdmin(admin, 'admin_operations');
      const plainUser = await createUser(admin, 'plain');

      await assert.rejects(
        () =>
          as(signedIn(plainUser), (c) =>
            c.query('select public.set_whatsapp_first_contact_settings(2, null)'),
          ),
        /forbidden_admin_only/,
      );

      const updated = await run(
        as,
        opsAdmin,
        `select public.set_whatsapp_first_contact_settings(
           2,
           jsonb_build_object('welcome_body', 'Hello from AskAlert AI.')
         ) as r`,
      );
      assert.equal(updated.rows[0].r.allowance, 2);
      assert.equal(updated.rows[0].r.texts.welcome_body, 'Hello from AskAlert AI.');

      const audit = await admin.query(
        "select count(*)::int as n from public.audit_log where action = 'whatsapp_first_contact_settings_updated'",
      );
      assert.ok(audit.rows[0].n >= 1);
    },
  },
];
