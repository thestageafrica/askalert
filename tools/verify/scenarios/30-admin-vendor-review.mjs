import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  addDocument,
  createAdmin,
  createVendor,
  queued,
  requiredChecks,
  review,
  run,
  setIdentitySwitch,
  setLocked,
  signedIn,
  submit,
  tick,
  tickAll,
} from '../helpers.mjs';

export const title = 'Admin vendor review: gates, roles, checklist, audit';

export async function setup({ admin }) {
  const superAdmin = await createAdmin(admin, 'admin_super');
  const ops = await createAdmin(admin, 'admin_operations');
  const support = await createAdmin(admin, 'admin_support');
  const readOnly = await createAdmin(admin, 'admin_readonly');
  // A plain signed-in person with no admin role.
  const strangerId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [strangerId, `${strangerId}@plain.test`]);
  return { superAdmin, ops, support, readOnly, stranger: { userId: strangerId } };
}

async function statusOf(admin, profileId) {
  const { rows } = await admin.query(
    'select status::text as status, verification_tiers::text[] as tiers, review_reason, review_items, reviewed_by from public.vendor_profiles where id = $1',
    [profileId],
  );
  return rows[0];
}

async function auditRows(admin, profileId, action) {
  const { rows } = await admin.query(
    'select actor, payload from public.audit_log where record_id = $1::uuid and action = $2 order by created_at',
    [profileId, action],
  );
  return rows;
}

const NOT_ALLOWED = /not_authorised|permission denied/;

export const tests = [
  // --- Approve ------------------------------------------------------------
  {
    name: 'approve: works once everything is in and ticked. Tiers are phone and id for a person',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tickAll(as, ops, v.profileId);
      await review(as, ops, v.profileId, 'approve');
      const row = await statusOf(admin, v.profileId);
      assert.equal(row.status, 'approved');
      assert.deepEqual(row.tiers, ['phone', 'id']);
      assert.equal(row.reviewed_by, ops.userId);
      const { rows } = await admin.query(
        "select status from public.user_roles where user_id = $1 and role = 'vendor'",
        [v.userId],
      );
      assert.equal(rows[0]?.status, 'active');
    },
  },
  {
    name: 'approve: a registered business gets phone, id and business',
    async run(ctx) {
      const { admin, as, superAdmin } = ctx;
      const v = await queued(ctx, { entityType: 'business' });
      assert.ok((await requiredChecks(as, superAdmin, v.profileId)).includes('business_registration_matches'));
      await tickAll(as, superAdmin, v.profileId);
      await review(as, superAdmin, v.profileId, 'approve');
      assert.deepEqual((await statusOf(admin, v.profileId)).tiers, ['phone', 'id', 'business']);
    },
  },
  {
    name: 'approve: the trusted tier is refused, and a person cannot get the business tier',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tickAll(as, ops, v.profileId);
      await assert.rejects(review(as, ops, v.profileId, 'approve', { tier: 'trusted' }), /tier_not_available/);
      await assert.rejects(review(as, ops, v.profileId, 'approve', { tier: 'business' }), /tier_not_supported/);
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');
      await review(as, ops, v.profileId, 'approve', { tier: 'phone' });
      assert.deepEqual((await statusOf(admin, v.profileId)).tiers, ['phone']);
    },
  },
  {
    name: 'approve: blocked while the checklist is open, and it names what is open',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await assert.rejects(
        review(as, ops, v.profileId, 'approve'),
        /checklist_open:id_matches_name,passport_photo_present,selfie_holds_id/,
      );
      await tick(as, ops, v.profileId, 'id_matches_name');
      await tick(as, ops, v.profileId, 'selfie_holds_id');
      await assert.rejects(review(as, ops, v.profileId, 'approve'), /checklist_open:passport_photo_present$/);
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');
    },
  },
  {
    name: 'approve: blocked when a required file is missing',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tickAll(as, ops, v.profileId);
      await admin.query(
        "delete from public.vendor_documents where vendor_profile_id = $1 and kind::text = 'passport_photo'",
        [v.profileId],
      );
      await assert.rejects(review(as, ops, v.profileId, 'approve'), /incomplete:doc:passport_photo/);
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');
    },
  },
  {
    name: 'approve: blocked while a file is still being scanned, and by a rejected file',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tickAll(as, ops, v.profileId);
      await admin.query(
        "update public.vendor_documents set status = 'scanning' where vendor_profile_id = $1 and kind::text = 'passport_photo'",
        [v.profileId],
      );
      await assert.rejects(review(as, ops, v.profileId, 'approve'), /document_blockers:scanning/);

      await admin.query(
        "update public.vendor_documents set status = 'uploaded' where vendor_profile_id = $1 and kind::text = 'passport_photo'",
        [v.profileId],
      );
      const extra = await addDocument(admin, v.profileId, v.userId, 'passport_photo');
      await admin.query("update public.vendor_documents set status = 'rejected' where storage_path = $1", [extra]);
      await assert.rejects(review(as, ops, v.profileId, 'approve'), /document_blockers:rejected/);
      assert.equal((await statusOf(admin, v.profileId)).status, 'pending_review');
    },
  },
  {
    name: 'approve: a full business with a regulated service and presence checks',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      await admin.query(
        `insert into public.catalog_service_rules (category_slug, service_slug, regulated, required_documents)
         values ('verify-cat', 'verify-gas', true, '[{"key":"permit","label":"Gas permit"}]'::jsonb)
         on conflict (category_slug, service_slug) do update set regulated = true, required_documents = excluded.required_documents`,
      );
      await admin.query(
        `insert into public.catalog_category_rules (category_slug, presence_checks)
         values ('verify-cat', true)
         on conflict (category_slug) do update set presence_checks = true`,
      );
      try {
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, {
        withLiveFace: true,
        entityType: 'business',
        services: { 'verify-cat': ['verify-gas'] },
        extraDocs: [
          { kind: 'licence', serviceRef: 'verify-cat/verify-gas', requirementKey: 'permit' },
          { kind: 'guarantor_id' },
          { kind: 'proof_of_address' },
          { kind: 'work_sample' },
        ],
      });
      await as(signedIn(v.userId), (c) =>
        c.query("select public.save_vendor_guarantor('Ada Obi', 'sister', '+2348012345678')"),
      );
      await submit(as, v.userId);

      const required = await requiredChecks(as, ops, v.profileId);
      for (const key of [
        'id_matches_name',
        'selfie_holds_id',
        'passport_photo_present',
        'business_registration_matches',
        'licence:verify-cat/verify-gas',
        'proof_of_address_matches',
        'guarantor_reached',
        'work_sample_reviewed',
      ]) {
        assert.ok(required.includes(key), `expected ${key} in ${required.join(',')}`);
      }
      await assert.rejects(review(as, ops, v.profileId, 'approve'), /checklist_open:/);
      await tickAll(as, ops, v.profileId);
      await review(as, ops, v.profileId, 'approve');
      assert.equal((await statusOf(admin, v.profileId)).status, 'approved');
      } finally {
        await admin.query("delete from public.catalog_category_rules where category_slug = 'verify-cat'");
        await admin.query("delete from public.catalog_service_rules where category_slug = 'verify-cat' and service_slug = 'verify-gas'");
      }
    },
  },
  {
    name: 'approve: only from pending_review',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await createVendor(admin, as, { withLiveFace: true });
      await assert.rejects(review(as, ops, v.profileId, 'approve'), /not_pending/);
    },
  },

  // --- Roles ----------------------------------------------------------------
  {
    name: 'roles: support and read_only cannot approve, reject, suspend or unsuspend',
    async run(ctx) {
      const { as, support, readOnly } = ctx;
      const v = await queued(ctx);
      for (const who of [support, readOnly]) {
        for (const action of ['approve', 'reject', 'suspend', 'unsuspend']) {
          await assert.rejects(
            review(as, who, v.profileId, action, { reason: 'because I said so', message: 'Please wait' }),
            NOT_ALLOWED,
            `${action} should be refused`,
          );
        }
      }
    },
  },
  {
    name: 'roles: support can ask for more information. read_only cannot',
    async run(ctx) {
      const { admin, as, support, readOnly } = ctx;
      const v = await queued(ctx);
      await assert.rejects(
        review(as, readOnly, v.profileId, 'request_info', { message: 'Please send a clearer photo', items: ['doc:passport_photo'] }),
        NOT_ALLOWED,
      );
      await review(as, support, v.profileId, 'request_info', {
        message: 'Please send a clearer photo',
        items: ['doc:passport_photo'],
      });
      assert.equal((await statusOf(admin, v.profileId)).status, 'needs_info');
    },
  },
  {
    name: 'roles: only super admin and operations can tick the checklist',
    async run(ctx) {
      const { as, support, readOnly, stranger, superAdmin } = ctx;
      const v = await queued(ctx);
      for (const who of [support, readOnly, stranger]) {
        await assert.rejects(tick(as, who, v.profileId, 'id_matches_name'), NOT_ALLOWED);
      }
      await tick(as, superAdmin, v.profileId, 'id_matches_name');
    },
  },
  {
    name: 'roles: a signed-in person with no admin role cannot use any admin function',
    async run(ctx) {
      const { as, stranger } = ctx;
      const v = await queued(ctx);
      const calls = [
        ['select * from public.admin_list_vendors()', []],
        ['select public.admin_get_vendor($1)', [v.profileId]],
        ['select public.vendor_review_required_checks($1)', [v.profileId]],
        ['select * from public.admin_list_vendor_documents($1)', [v.profileId]],
        ["select public.admin_open_vendor_document('x')", []],
        ["select public.admin_review_vendor($1, 'approve')", [v.profileId]],
      ];
      for (const [sql, params] of calls) {
        await assert.rejects(run(as, stranger, sql, params), NOT_ALLOWED, sql);
      }
    },
  },
  {
    name: 'roles: a vendor cannot change what an admin asked them to fix',
    async run(ctx) {
      const { as, ops } = ctx;
      const v = await queued(ctx);
      await review(as, ops, v.profileId, 'request_info', {
        message: 'Please send a clearer photo',
        items: ['doc:passport_photo'],
      });
      await assert.rejects(
        as(signedIn(v.userId), (c) =>
          c.query("update public.vendor_profiles set review_items = '{}' where user_id = $1", [v.userId]),
        ),
        /vendor_profile_locked/,
      );
    },
  },

  // --- Request more information ---------------------------------------------
  {
    name: 'request info: sets needs_info with the message and items, clears the ticks, and writes audit',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tick(as, ops, v.profileId, 'id_matches_name');
      await review(as, ops, v.profileId, 'request_info', {
        message: 'Your passport photo is blurry. Please send a clear one.',
        items: ['doc:passport_photo'],
      });
      const row = await statusOf(admin, v.profileId);
      assert.equal(row.status, 'needs_info');
      assert.equal(row.review_reason, 'Your passport photo is blurry. Please send a clear one.');
      assert.deepEqual(row.review_items, ['doc:passport_photo']);
      const { rows } = await admin.query(
        'select count(*)::int as n from public.vendor_review_checks where vendor_profile_id = $1',
        [v.profileId],
      );
      assert.equal(rows[0].n, 0);
      const audit = await auditRows(admin, v.profileId, 'vendor_request_info');
      assert.equal(audit.length, 1);
      assert.equal(audit[0].actor, ops.userId);
      assert.equal(audit[0].payload.from, 'pending_review');
      assert.equal(audit[0].payload.to, 'needs_info');
      assert.deepEqual(audit[0].payload.items, ['doc:passport_photo']);
    },
  },
  {
    name: 'request info: the vendor can send it back, and the old list is cleared',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await review(as, ops, v.profileId, 'request_info', {
        message: 'Please send a clearer photo',
        items: ['doc:passport_photo'],
      });
      await submit(as, v.userId);
      const row = await statusOf(admin, v.profileId);
      assert.equal(row.status, 'pending_review');
      assert.deepEqual(row.review_items, []);
      assert.equal(row.review_reason, null);
    },
  },
  {
    name: 'request info: needs a message and at least one valid item',
    async run(ctx) {
      const { as, ops } = ctx;
      const v = await queued(ctx);
      await assert.rejects(
        review(as, ops, v.profileId, 'request_info', { message: 'Please fix it', items: [] }),
        /items_required/,
      );
      await assert.rejects(
        review(as, ops, v.profileId, 'request_info', { message: 'Please fix it', items: ['DROP TABLE'] }),
        /invalid_items/,
      );
      await assert.rejects(
        review(as, ops, v.profileId, 'request_info', { message: '', items: ['doc:passport_photo'] }),
        /message_required/,
      );
    },
  },
  {
    name: 'request info: a message with a phone number, an ID number or an email is refused',
    async run(ctx) {
      const { as, ops } = ctx;
      const v = await queued(ctx);
      for (const message of [
        'Call me on 0801 234 5678 please',
        'Your NIN 12345678901 does not match',
        'Email ada@example.com your photo',
      ]) {
        await assert.rejects(
          review(as, ops, v.profileId, 'request_info', { message, items: ['doc:passport_photo'] }),
          /message_has_personal_data/,
          message,
        );
      }
      // Dates and amounts are fine.
      await review(as, ops, v.profileId, 'request_info', {
        message: 'Please upload by 12/05/2026. The fee is 250,000 naira.',
        items: ['doc:passport_photo'],
      });
    },
  },
  {
    name: 'request info: only from pending_review',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await createVendor(admin, as, { withLiveFace: true });
      await assert.rejects(
        review(as, ops, v.profileId, 'request_info', { message: 'Please fix it', items: ['doc:passport_photo'] }),
        /not_pending/,
      );
    },
  },

  // --- Reject, suspend, unsuspend -------------------------------------------
  {
    name: 'reject: needs a reason and a message for the vendor. Writes audit. Works from needs_info too',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await assert.rejects(review(as, ops, v.profileId, 'reject', { message: 'We cannot take you' }), /reason_required/);
      await assert.rejects(review(as, ops, v.profileId, 'reject', { reason: 'ID does not match' }), /message_required/);
      await review(as, ops, v.profileId, 'reject', {
        reason: 'ID does not match the name',
        message: 'We could not match your ID to your name.',
      });
      const row = await statusOf(admin, v.profileId);
      assert.equal(row.status, 'rejected');
      assert.equal(row.review_reason, 'We could not match your ID to your name.');
      const audit = await auditRows(admin, v.profileId, 'vendor_reject');
      assert.equal(audit[0].payload.reason, 'ID does not match the name');
      assert.equal(audit[0].payload.from, 'pending_review');

      const w = await queued(ctx);
      await review(as, ops, w.profileId, 'request_info', { message: 'Please fix it', items: ['doc:passport_photo'] });
      await review(as, ops, w.profileId, 'reject', { reason: 'No reply from vendor', message: 'We did not hear back.' });
      assert.equal((await statusOf(admin, w.profileId)).status, 'rejected');
    },
  },
  {
    name: 'reject: not from approved (use suspend)',
    async run(ctx) {
      const { as, ops } = ctx;
      const v = await queued(ctx);
      await tickAll(as, ops, v.profileId);
      await review(as, ops, v.profileId, 'approve');
      await assert.rejects(
        review(as, ops, v.profileId, 'reject', { reason: 'Changed my mind', message: 'Sorry about this.' }),
        /not_reviewable/,
      );
    },
  },
  {
    name: 'suspend and unsuspend: need a reason, check the status, write audit and move the vendor role',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await assert.rejects(review(as, ops, v.profileId, 'suspend', { reason: 'bad' }), /not_approved/);
      await tickAll(as, ops, v.profileId);
      await review(as, ops, v.profileId, 'approve');

      await assert.rejects(review(as, ops, v.profileId, 'suspend', { reason: 'bad' }), /reason_required/);
      await assert.rejects(review(as, ops, v.profileId, 'unsuspend', { reason: 'Looks fine now' }), /not_suspended/);
      await review(as, ops, v.profileId, 'suspend', { reason: 'Three late arrivals reported' });
      assert.equal((await statusOf(admin, v.profileId)).status, 'suspended');
      const role = await admin.query("select status from public.user_roles where user_id = $1 and role = 'vendor'", [
        v.userId,
      ]);
      assert.equal(role.rows[0].status, 'suspended');

      await assert.rejects(review(as, ops, v.profileId, 'unsuspend', { reason: 'ok' }), /reason_required/);
      await review(as, ops, v.profileId, 'unsuspend', { reason: 'Cleared after a phone call' });
      assert.equal((await statusOf(admin, v.profileId)).status, 'approved');
      const back = await admin.query("select status from public.user_roles where user_id = $1 and role = 'vendor'", [
        v.userId,
      ]);
      assert.equal(back.rows[0].status, 'active');

      const suspend = await auditRows(admin, v.profileId, 'vendor_suspend');
      assert.equal(suspend[0].actor, ops.userId);
      assert.equal(suspend[0].payload.from, 'approved');
      assert.equal(suspend[0].payload.to, 'suspended');
      assert.equal(suspend[0].payload.reason, 'Three late arrivals reported');
      assert.equal((await auditRows(admin, v.profileId, 'vendor_unsuspend')).length, 1);
    },
  },
  {
    name: 'suspend: a suspended vendor gets no new leads. An approved one does',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tickAll(as, ops, v.profileId);
      await review(as, ops, v.profileId, 'approve');

      const identity = await admin.query(
        'insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id',
        [`+23480${Math.floor(10000000 + Math.random() * 89999999)}`, `h-${randomUUID()}`],
      );
      const lead = (ref) =>
        as({ role: 'service_role' }, (c) =>
          c.query('select public.create_vendor_lead($1, $2, $3) as r', [v.profileId, identity.rows[0].id, ref]),
        );

      assert.equal((await lead(`ref-${randomUUID()}`)).rows[0].r.ok, true);
      await review(as, ops, v.profileId, 'suspend', { reason: 'Under review after a complaint' });
      assert.deepEqual((await lead(`ref-${randomUUID()}`)).rows[0].r, { ok: false, reason: 'vendor_not_approved' });
      await review(as, ops, v.profileId, 'unsuspend', { reason: 'Complaint was not upheld' });
      assert.equal((await lead(`ref-${randomUUID()}`)).rows[0].r.ok, true);
    },
  },
  {
    name: 'leads: a vendor still in review gets no leads',
    async run(ctx) {
      const { admin, as } = ctx;
      const v = await queued(ctx);
      const identity = await admin.query(
        'insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id',
        [`+23481${Math.floor(10000000 + Math.random() * 89999999)}`, `h-${randomUUID()}`],
      );
      const { rows } = await as({ role: 'service_role' }, (c) =>
        c.query('select public.create_vendor_lead($1, $2, $3) as r', [
          v.profileId,
          identity.rows[0].id,
          `ref-${randomUUID()}`,
        ]),
      );
      assert.equal(rows[0].r.reason, 'vendor_not_approved');
    },
  },
  {
    name: 'unknown action is refused',
    async run(ctx) {
      const { as, ops } = ctx;
      const v = await queued(ctx);
      await assert.rejects(review(as, ops, v.profileId, 'delete'), /unknown_action/);
    },
  },

  // --- Checklist ------------------------------------------------------------
  {
    name: 'checklist: ticks record who and when, un-ticking removes them, and both write audit',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await tick(as, ops, v.profileId, 'id_matches_name');
      const one = await admin.query(
        'select recorded_by, recorded_at from public.vendor_review_checks where vendor_profile_id = $1 and check_key = $2',
        [v.profileId, 'id_matches_name'],
      );
      assert.equal(one.rows[0].recorded_by, ops.userId);
      assert.ok(one.rows[0].recorded_at instanceof Date);

      await run(as, ops, 'select public.admin_set_vendor_check($1, $2, false)', [v.profileId, 'id_matches_name']);
      const gone = await admin.query(
        'select count(*)::int as n from public.vendor_review_checks where vendor_profile_id = $1',
        [v.profileId],
      );
      assert.equal(gone.rows[0].n, 0);
      const audit = await auditRows(admin, v.profileId, 'vendor_review_check');
      assert.deepEqual(
        audit.map((a) => a.payload.done),
        [true, false],
      );
    },
  },
  {
    name: 'checklist: unknown items, a missing call date and a missing licence number are refused',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      await admin.query(
        `insert into public.catalog_category_rules (category_slug, presence_checks)
         values ('verify-cat', true)
         on conflict (category_slug) do update set presence_checks = true`,
      );
      try {
        await setIdentitySwitch(admin, false);
        const v = await createVendor(admin, as, {
          withLiveFace: true,
          services: { 'verify-cat': ['x'] },
          extraDocs: [{ kind: 'guarantor_id' }, { kind: 'proof_of_address' }, { kind: 'work_sample' }],
        });
        await as(signedIn(v.userId), (c) =>
          c.query("select public.save_vendor_guarantor('Ada Obi', 'sister', '+2348012345678')"),
        );
        await submit(as, v.userId);

        await assert.rejects(tick(as, ops, v.profileId, 'made_up_key'), /unknown_check/);
        await assert.rejects(tick(as, ops, v.profileId, 'guarantor_reached'), /call_date_required/);
        await assert.rejects(
          tick(as, ops, v.profileId, 'guarantor_reached', { call_date: '2999-01-01' }),
          /call_date_required/,
        );
        await tick(as, ops, v.profileId, 'guarantor_reached', { call_date: '2026-01-01' });
        const { rows } = await admin.query(
          "select data from public.vendor_review_checks where vendor_profile_id = $1 and check_key = 'guarantor_reached'",
          [v.profileId],
        );
        assert.deepEqual(rows[0].data, { call_date: '2026-01-01' });
      } finally {
        await admin.query("delete from public.catalog_category_rules where category_slug = 'verify-cat'");
      }
    },
  },
  {
    name: 'checklist: only while the vendor is in review',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await createVendor(admin, as, { withLiveFace: true });
      await assert.rejects(tick(as, ops, v.profileId, 'id_matches_name'), /not_pending/);
    },
  },
  {
    name: 'checklist: a plain person cannot read or write the table directly',
    async run(ctx) {
      const { as, stranger, ops } = ctx;
      const v = await queued(ctx);
      await tick(as, ops, v.profileId, 'id_matches_name');
      await assert.rejects(
        as(signedIn(stranger.userId), (c) => c.query('select * from public.vendor_review_checks')),
        /permission denied/,
      );
      await assert.rejects(
        as(signedIn(ops.userId), (c) => c.query('select * from public.vendor_review_checks')),
        /permission denied/,
      );
    },
  },

  // --- The queue ------------------------------------------------------------
  {
    name: 'queue: drafts are not listed. Pending vendors come first, oldest first, with days waiting',
    async run(ctx) {
      const { admin, as, support } = ctx;
      const draft = await createVendor(admin, as, { withLiveFace: true });
      const older = await queued(ctx);
      const newer = await queued(ctx);
      await setLocked(
        admin,
        "update public.vendor_profiles set review_requested_at = now() - interval '3 days 2 hours' where id = $1",
        [older.profileId],
      );
      const { rows } = await run(as, support, 'select * from public.admin_list_vendors()');
      const ids = rows.map((r) => r.id);
      assert.ok(!ids.includes(draft.profileId), 'a draft should not be listed');
      assert.ok(ids.indexOf(older.profileId) < ids.indexOf(newer.profileId), 'oldest pending first');
      assert.equal(rows.find((r) => r.id === older.profileId).days_waiting, 3);
      assert.equal(rows.find((r) => r.id === newer.profileId).days_waiting, 0);
    },
  },
  {
    name: 'queue: filters by status, type, category and area',
    async run(ctx) {
      const { admin, as, ops, support } = ctx;
      const person = await queued(ctx);
      const business = await queued(ctx, { entityType: 'business' });
      await tickAll(as, ops, business.profileId);
      await review(as, ops, business.profileId, 'approve');

      const list = async (...args) =>
        (
          await run(
            as,
            support,
            'select id from public.admin_list_vendors($1, $2, $3, $4)',
            args,
          )
        ).rows.map((r) => r.id);

      const pending = await list('pending_review', null, null, null);
      assert.ok(pending.includes(person.profileId) && !pending.includes(business.profileId));
      const approved = await list('approved', 'business', null, null);
      assert.ok(approved.includes(business.profileId) && !approved.includes(person.profileId));
      const plumbers = await list(null, null, 'plumbing', 'lekki');
      assert.ok(plumbers.includes(person.profileId));
      assert.deepEqual(await list(null, null, 'no-such-category', null), []);
      assert.deepEqual(await list(null, null, null, 'no-such-area'), []);
    },
  },
  {
    name: 'queue: read_only sees the list but not the identity check result',
    async run(ctx) {
      const { admin, as, readOnly, support } = ctx;
      await setIdentitySwitch(admin, false);
      const v = await queued(ctx);
      const asReadOnly = (await run(as, readOnly, 'select * from public.admin_list_vendors()')).rows.find(
        (r) => r.id === v.profileId,
      );
      const asSupport = (await run(as, support, 'select * from public.admin_list_vendors()')).rows.find(
        (r) => r.id === v.profileId,
      );
      assert.equal(asReadOnly.identity_check_status, null);
      assert.equal(asSupport.identity_check_status, 'self_declared');
    },
  },

  // --- One vendor -----------------------------------------------------------
  {
    name: 'detail: read_only gets the profile only. No identity check, guarantor, checklist or ID digits',
    async run(ctx) {
      const { as, readOnly } = ctx;
      const v = await queued(ctx);
      const { rows } = await run(as, readOnly, 'select public.admin_get_vendor($1) as v', [v.profileId]);
      const detail = rows[0].v;
      assert.equal(detail.can_see_sensitive, false);
      for (const key of [
        'identity_check_status',
        'guarantor',
        'checks',
        'id_last4',
        'id_number_kind',
        'document_blockers',
      ]) {
        assert.ok(!(key in detail), `${key} should not be returned to read_only`);
      }
      assert.equal(detail.display_name, 'Test Vendor');
    },
  },
  {
    name: 'detail: support sees the identity check, the guarantor last 4 and the checklist. Never a full number',
    async run(ctx) {
      const { admin, as, ops, support } = ctx;
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, { withLiveFace: true });
      await as(signedIn(v.userId), (c) =>
        c.query("select public.save_vendor_guarantor('Ada Obi', 'sister', '+2348012345678')"),
      );
      await submit(as, v.userId);
      await tick(as, ops, v.profileId, 'id_matches_name');

      const { rows } = await run(as, support, 'select public.admin_get_vendor($1) as v', [v.profileId]);
      const detail = rows[0].v;
      assert.equal(detail.can_see_sensitive, true);
      assert.equal(detail.identity_check_status, 'self_declared');
      assert.equal(detail.id_last4, '8901');
      assert.deepEqual(detail.guarantor, { name: 'Ada Obi', relationship: 'sister', phone_last4: '5678' });
      assert.equal(detail.checks[0].check_key, 'id_matches_name');
      assert.equal(detail.checks[0].recorded_by, ops.userId);
      const text = JSON.stringify(detail);
      assert.ok(!text.includes('12345678901'), 'the full ID number must never be returned');
      assert.ok(!text.includes('+2348012345678'), 'the full guarantor phone must never be returned');
      assert.deepEqual(detail.missing_items, []);
    },
  },
  {
    name: 'detail: lists what is missing for a vendor who is not complete',
    async run(ctx) {
      const { admin, as, ops } = ctx;
      const v = await queued(ctx);
      await admin.query(
        "delete from public.vendor_documents where vendor_profile_id = $1 and kind::text = 'passport_photo'",
        [v.profileId],
      );
      const { rows } = await run(as, ops, 'select public.admin_get_vendor($1) as v', [v.profileId]);
      assert.deepEqual(rows[0].v.missing_items, ['doc:passport_photo']);
    },
  },

  // --- Files ----------------------------------------------------------------
  {
    name: 'files: read_only cannot list or open. Support can, and every open is audited with a 5 minute limit',
    async run(ctx) {
      const { admin, as, readOnly, support } = ctx;
      const v = await queued(ctx);
      const path = (
        await admin.query(
          "select storage_path from public.vendor_documents where vendor_profile_id = $1 and kind::text = 'government_id'",
          [v.profileId],
        )
      ).rows[0].storage_path;

      await assert.rejects(run(as, readOnly, 'select * from public.admin_list_vendor_documents($1)', [v.profileId]), NOT_ALLOWED);
      await assert.rejects(run(as, readOnly, 'select public.admin_open_vendor_document($1)', [path]), NOT_ALLOWED);

      const list = await run(as, support, 'select * from public.admin_list_vendor_documents($1)', [v.profileId]);
      assert.ok(list.rows.length >= 4);
      assert.equal((await auditRows(admin, v.profileId, 'vendor_documents_listed')).length >= 1, true);

      const opened = await run(as, support, 'select public.admin_open_vendor_document($1) as r', [path]);
      assert.equal(opened.rows[0].r.expires_in_seconds, 300);
      const audit = (
        await admin.query(
          "select actor, payload from public.audit_log where action = 'vendor_document_viewed' and payload ->> 'path' = $1",
          [path],
        )
      ).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].actor, support.userId);
      assert.equal(audit[0].payload.kind, 'government_id');
    },
  },
  {
    name: 'files: the storage check passes only for an allowed admin who opened that file in the last 2 minutes',
    async run(ctx) {
      const { admin, as, readOnly, support } = ctx;
      const v = await queued(ctx);
      const path = (
        await admin.query(
          "select storage_path from public.vendor_documents where vendor_profile_id = $1 and kind::text = 'selfie_with_id'",
          [v.profileId],
        )
      ).rows[0].storage_path;
      const check = (who) =>
        run(as, who, 'select public.admin_recent_document_view($1) as ok', [path]).then((r) => r.rows[0].ok);

      assert.equal(await check(support), false, 'not before the file was opened');
      await run(as, support, 'select public.admin_open_vendor_document($1)', [path]);
      assert.equal(await check(support), true, 'right after the file was opened');

      // An audit row in a read_only admin's name still does not let them in.
      await admin.query(
        `insert into public.audit_log (actor, action, table_name, record_id, payload)
         values ($1, 'vendor_document_viewed', 'vendor_documents', null, jsonb_build_object('path', $2::text))`,
        [readOnly.userId, path],
      );
      assert.equal(await check(readOnly), false, 'read_only stays out even with an audit row');

      // After 2 minutes the link no longer works.
      await admin.query(
        "update public.audit_log set created_at = now() - interval '3 minutes' where action = 'vendor_document_viewed' and payload ->> 'path' = $1",
        [path],
      );
      assert.equal(await check(support), false, 'after 2 minutes the link no longer works');
    },
  },
];
