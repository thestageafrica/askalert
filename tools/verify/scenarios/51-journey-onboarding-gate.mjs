import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  addDocument,
  createAdmin,
  createVendor,
  review,
  run,
  setIdentitySwitch,
  signedIn,
  submit,
  tickAll,
} from '../helpers.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Phase 8 gate, Journeys A and C: onboarding to approval, and the failure paths (database and functions)';

const NOT_ALLOWED = /not_authorised|permission denied/;
const REGULATED = { category: 'verify-gate-cat', service: 'verify-gate-gas' };

/** Journey A needs a regulated service and presence checks. Added for this scenario, removed after. */
async function addRegulatedCatalog(admin) {
  await admin.query(
    `insert into public.catalog_service_rules (category_slug, service_slug, regulated, required_documents)
     values ($1, $2, true, '[{"key":"permit","label":"Gas permit"}]'::jsonb)
     on conflict (category_slug, service_slug) do update set regulated = true, required_documents = excluded.required_documents`,
    [REGULATED.category, REGULATED.service],
  );
  await admin.query(
    `insert into public.catalog_category_rules (category_slug, presence_checks)
     values ($1, true)
     on conflict (category_slug) do update set presence_checks = true`,
    [REGULATED.category],
  );
}

async function removeRegulatedCatalog(admin) {
  await admin.query('delete from public.catalog_category_rules where category_slug = $1', [REGULATED.category]);
  await admin.query('delete from public.catalog_service_rules where category_slug = $1', [REGULATED.category]);
}

const statusOf = async (admin, profileId) =>
  (
    await admin.query(
      'select status::text as status, verification_tiers::text[] as tiers from public.vendor_profiles where id = $1',
      [profileId],
    )
  ).rows[0];

const notesOf = async (admin, userId) =>
  (
    await admin.query(
      "select title, url, data from public.notifications where user_id = $1 and event_type = 'vendor_status' order by created_at, id",
      [userId],
    )
  ).rows;

/** The files that stop an approval, as the database sees them. */
// Only the server asks this function directly; the admin app gets its answer through the review itself.
const blockersOf = async (as, profileId) =>
  (await as({ role: 'service_role' }, (c) => c.query('select public.vendor_document_approval_blockers($1) as b', [profileId]))).rows[0].b;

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
  await removeRegulatedCatalog(admin);
  await setIdentitySwitch(admin, false);
}

export const tests = [
  // --- Journey A: vendor onboarding to approval --------------------------------
  {
    name: 'Journey A, steps 1 and 2: a registered business with every file, and its rows exist',
    async run(ctx) {
      const { admin, as } = ctx;
      await addRegulatedCatalog(admin);
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, {
        withLiveFace: true,
        entityType: 'business',
        services: { [REGULATED.category]: [REGULATED.service] },
        extraDocs: [
          { kind: 'licence', serviceRef: `${REGULATED.category}/${REGULATED.service}`, requirementKey: 'permit' },
          { kind: 'guarantor_id' },
          { kind: 'proof_of_address' },
          { kind: 'work_sample' },
        ],
      });
      const profile = await admin.query(
        'select entity_type::text as entity, business_name from public.vendor_profiles where id = $1',
        [v.profileId],
      );
      assert.equal(profile.rows[0].entity, 'business');
      assert.equal(profile.rows[0].business_name, 'Test Co');

      const docs = await admin.query(
        `select kind::text as kind, storage_path from public.vendor_documents where vendor_profile_id = $1`,
        [v.profileId],
      );
      const kinds = docs.rows.map((r) => r.kind);
      for (const kind of ['government_id', 'selfie_with_id', 'passport_photo', 'live_face', 'business_registration', 'business_address_proof', 'licence', 'guarantor_id', 'proof_of_address', 'work_sample']) {
        assert.ok(kinds.includes(kind), `a ${kind} row exists`);
      }
      assert.ok(docs.rows.every((r) => r.storage_path.startsWith(`${v.profileId}/`)), 'every file sits under the vendor');
    },
  },
  {
    name: 'Journey A, step 3: a plumber with only an ID and a selfie cannot submit, and the missing list is shown',
    async run(ctx) {
      const { admin, as } = ctx;
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, { withLiveFace: false });
      await admin.query("delete from public.vendor_documents where vendor_profile_id = $1 and kind::text = 'passport_photo'", [v.profileId]);
      await assert.rejects(submit(as, v.userId), (err) => {
        assert.match(err.message, /incomplete:/);
        assert.match(err.message, /doc:passport_photo/);
        assert.match(err.message, /doc:live_face/);
        return true;
      });
      assert.equal((await statusOf(admin, v.profileId)).status, 'draft', 'the profile is still a draft');
    },
  },
  {
    name: 'Journey A, steps 4 to 6: admin asks for one item, the vendor fixes it and resubmits, admin approves with the right tiers',
    async run(ctx) {
      const { admin, as, ops, support } = ctx;
      await addRegulatedCatalog(admin);
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, {
        withLiveFace: true,
        entityType: 'business',
        services: { [REGULATED.category]: [REGULATED.service] },
        extraDocs: [
          { kind: 'licence', serviceRef: `${REGULATED.category}/${REGULATED.service}`, requirementKey: 'permit' },
          { kind: 'guarantor_id' },
          { kind: 'proof_of_address' },
          { kind: 'work_sample' },
        ],
      });
      await as(signedIn(v.userId), (c) => c.query("select public.save_vendor_guarantor('Ada Obi', 'sister', '+2348012345678')"));
      await submit(as, v.userId);
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');

      // Step 4: support asks for one item only.
      await review(as, support, v.profileId, 'request_info', {
        message: 'Please send a clearer photo of your government ID.',
        items: ['doc:government_id'],
      });
      assert.equal((await statusOf(admin, v.profileId)).status, 'needs_info');
      const asked = (await notesOf(admin, v.userId)).at(-1);
      assert.equal(asked.data.kind, 'needs_info');
      assert.equal(asked.url, '/vendor/onboarding/?step=documents', 'Fix this goes to the documents step');

      // Step 5: the vendor uploads the new file and resubmits. Nothing else is asked again.
      await addDocument(admin, v.profileId, v.userId, 'government_id');
      await submit(as, v.userId);
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');

      // Step 6: approve with the right tiers, and the vendor is told.
      await tickAll(as, ops, v.profileId);
      await review(as, ops, v.profileId, 'approve');
      const row = await statusOf(admin, v.profileId);
      assert.equal(row.status, 'approved');
      assert.deepEqual([...row.tiers].sort(), ['business', 'id', 'phone']);
      const last = (await notesOf(admin, v.userId)).at(-1);
      assert.equal(last.title, 'You are approved');
      assert.equal(last.url, '/vendor/leads/');
    },
  },

  // --- Journey C: the failure paths --------------------------------------------
  {
    name: 'Journey C: approve is blocked while a file is still scanning, and the vendor is told nothing changed',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, { withLiveFace: true, status: 'pending_review' });
      await tickAll(as, ops, v.profileId);
      await admin.query("update public.vendor_documents set status = 'scanning' where vendor_profile_id = $1 and kind::text = 'passport_photo'", [v.profileId]);
      const before = (await notesOf(admin, v.userId)).length;
      await assert.rejects(review(as, ops, v.profileId, 'approve'), /document_blockers:scanning/);
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');
      assert.equal((await notesOf(admin, v.userId)).length, before, 'no new status message went out');
    },
  },
  {
    name: 'Journey C: a person who is not an admin cannot approve, even the vendor themself',
    async run(ctx) {
      const { admin, as, ops, support, readOnly, stranger } = ctx;
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, { withLiveFace: true, status: 'pending_review' });
      await tickAll(as, ops, v.profileId);
      for (const who of [{ userId: v.userId }, stranger, support, readOnly]) {
        await assert.rejects(review(as, who, v.profileId, 'approve'), NOT_ALLOWED);
      }
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');
    },
  },
  {
    name: 'Journey C: an expired document stops counting, approve names it as missing, and admins see it as expired',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, { withLiveFace: true, status: 'pending_review' });
      await tickAll(as, ops, v.profileId);
      await admin.query(
        "update public.vendor_documents set expires_at = timezone('utc', now()) - interval '1 minute' where vendor_profile_id = $1 and kind::text = 'passport_photo'",
        [v.profileId],
      );

      const listed = await run(as, ops, 'select * from public.admin_list_vendor_documents($1)', [v.profileId]);
      const passport = listed.rows.find((r) => r.kind === 'passport_photo');
      assert.equal(passport.status, 'expired');

      // The requirement check runs first and an expired file no longer counts, so the passport is named.
      await assert.rejects(() => run(as, ops, 'select public.vendor_document_approval_blockers($1)', [v.profileId]), /permission denied/);
      await assert.rejects(review(as, ops, v.profileId, 'approve'), /incomplete:doc:passport_photo/);
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');
      const before = await blockersOf(as, v.profileId);
      assert.deepEqual(before.map((b) => b.reason), ['expired'], 'the old passport is the only blocker');

      // A new file puts the requirement back, and the old expired file no longer blocks approval.
      await addDocument(admin, v.profileId, v.userId, 'passport_photo');
      assert.deepEqual(await blockersOf(as, v.profileId), [], 'the replacement clears the blocker');
      await review(as, ops, v.profileId, 'approve');
      assert.equal((await statusOf(admin, v.profileId)).status, 'approved');
    },
  },
];
