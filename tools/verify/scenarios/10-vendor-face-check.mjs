import assert from 'node:assert/strict';
import { createVendor, NIN, profileRow, setIdentitySwitch, setLocked, submit } from '../helpers.mjs';

export const title = 'Vendor face check: the submit gate and the identity functions';

const service = (as, fn) => as({ role: 'service_role' }, fn);

export const tests = [
  {
    name: 'the switch is seeded OFF',
    async run({ admin }) {
      const { rows } = await admin.query(
        "select value from public.app_settings where key = 'verification.identity_check_enabled'",
      );
      assert.equal(rows.length, 1, 'the setting row should be seeded');
      assert.deepEqual(rows[0].value, { enabled: false });
    },
  },

  // --- Switch OFF -----------------------------------------------------------
  {
    name: 'OFF: a vendor with a live photo submits, and the check status stays self_declared',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, { withLiveFace: true });
      await submit(as, v.userId);
      assert.deepEqual(await profileRow(admin, v.profileId), {
        status: 'pending_review',
        identity_check_status: 'self_declared',
      });
    },
  },
  {
    name: 'OFF: a vendor without a live photo is refused and asked for the live photo',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as);
      await assert.rejects(submit(as, v.userId), /incomplete:.*doc:live_face/);
      assert.equal((await profileRow(admin, v.profileId)).status, 'draft');
    },
  },
  {
    name: 'OFF: face_check is never asked for',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as);
      await assert.rejects(submit(as, v.userId), (error) => !/face_check/.test(error.message));
    },
  },

  // --- Switch ON ------------------------------------------------------------
  {
    name: 'ON: a vendor who has not done the face check is refused with face_check',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, true);
      const v = await createVendor(admin, as);
      await assert.rejects(submit(as, v.userId), /incomplete:face_check$/);
      assert.equal((await profileRow(admin, v.profileId)).status, 'draft');
    },
  },
  {
    name: 'ON: the live photo is not asked for (face_check is the only thing missing)',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, true);
      const v = await createVendor(admin, as);
      await assert.rejects(submit(as, v.userId), (error) => error.message.endsWith('incomplete:face_check'));
    },
  },
  {
    name: 'ON: a vendor with a live photo but no face check is still refused',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, true);
      const v = await createVendor(admin, as, { withLiveFace: true });
      await assert.rejects(submit(as, v.userId), /incomplete:face_check/);
    },
  },
  {
    name: 'ON: matched submits, and the status stays matched',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, true);
      const v = await createVendor(admin, as, { identityStatus: 'matched' });
      await submit(as, v.userId);
      assert.deepEqual(await profileRow(admin, v.profileId), {
        status: 'pending_review',
        identity_check_status: 'matched',
      });
    },
  },
  {
    name: 'ON: manual and mismatch_final both submit (an admin decides by hand)',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, true);
      for (const identityStatus of ['manual', 'mismatch_final']) {
        const v = await createVendor(admin, as, { identityStatus });
        await submit(as, v.userId);
        assert.deepEqual(await profileRow(admin, v.profileId), {
          status: 'pending_review',
          identity_check_status: identityStatus,
        });
      }
    },
  },
  {
    name: 'ON: one mismatch is not enough to submit. The vendor can try once more',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, true);
      const v = await createVendor(admin, as, { identityStatus: 'mismatch' });
      await assert.rejects(submit(as, v.userId), /incomplete:face_check/);
    },
  },
  {
    name: 'ON then OFF: a vendor who finished the check is not asked for the live photo',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, false);
      const v = await createVendor(admin, as, { identityStatus: 'matched' });
      await submit(as, v.userId);
      assert.equal((await profileRow(admin, v.profileId)).status, 'pending_review');
    },
  },
  {
    name: 'the face check does not hide other missing things',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, true);
      const v = await createVendor(admin, as);
      await admin.query("delete from public.vendor_documents where vendor_profile_id = $1 and kind::text = 'passport_photo'", [
        v.profileId,
      ]);
      await assert.rejects(submit(as, v.userId), /incomplete:doc:passport_photo,face_check/);
    },
  },
  {
    name: 'a submitted vendor cannot submit again',
    async run({ admin, as }) {
      await setIdentitySwitch(admin, true);
      const v = await createVendor(admin, as, { identityStatus: 'matched' });
      await submit(as, v.userId);
      await assert.rejects(submit(as, v.userId), /already_submitted/);
    },
  },

  // --- The identity functions ------------------------------------------------
  {
    name: 'state: new vendor has an ID number, no mismatches, self_declared',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      const { rows } = await service(as, (c) =>
        c.query('select * from public.vendor_identity_state($1)', [v.profileId]),
      );
      assert.deepEqual(rows[0], { identity_check_status: 'self_declared', mismatches: 0, has_id_number: true });
    },
  },
  {
    name: 'state: has_id_number is false when no number is saved',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await admin.query('delete from private.vendor_identity_numbers where vendor_profile_id = $1', [v.profileId]);
      const { rows } = await service(as, (c) =>
        c.query('select has_id_number from public.vendor_identity_state($1)', [v.profileId]),
      );
      assert.equal(rows[0].has_id_number, false);
    },
  },
  {
    name: 'first mismatch saves mismatch and returns 1. second saves mismatch_final and returns 2',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await service(as, (c) => c.query("select public.record_vendor_identity_liveness($1, 'sess-1')", [v.profileId]));

      const first = await service(as, (c) =>
        c.query("select public.record_vendor_identity_check($1, 'mismatch') as n", [v.profileId]),
      );
      assert.equal(first.rows[0].n, 1);
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'mismatch');

      await service(as, (c) => c.query("select public.record_vendor_identity_liveness($1, 'sess-2')", [v.profileId]));
      const second = await service(as, (c) =>
        c.query("select public.record_vendor_identity_check($1, 'mismatch') as n", [v.profileId]),
      );
      assert.equal(second.rows[0].n, 2, 'a new session must keep the mismatch count');
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'mismatch_final');
    },
  },
  {
    name: 'a mismatch never changes the profile status',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await service(as, (c) => c.query("select public.record_vendor_identity_liveness($1, 'sess-1')", [v.profileId]));
      await service(as, (c) => c.query("select public.record_vendor_identity_check($1, 'mismatch')", [v.profileId]));
      assert.equal((await profileRow(admin, v.profileId)).status, 'draft');
    },
  },
  {
    name: 'matched and manual are saved as given',
    async run({ admin, as }) {
      for (const result of ['matched', 'manual']) {
        const v = await createVendor(admin, as);
        await service(as, (c) => c.query('select public.record_vendor_identity_check($1, $2)', [v.profileId, result]));
        assert.equal((await profileRow(admin, v.profileId)).identity_check_status, result);
      }
    },
  },
  {
    name: 'a mismatch with no liveness session is refused',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await assert.rejects(
        service(as, (c) => c.query("select public.record_vendor_identity_check($1, 'mismatch')", [v.profileId])),
        /no_liveness_session/,
      );
    },
  },
  {
    name: 'an unknown result is refused',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await assert.rejects(
        service(as, (c) => c.query("select public.record_vendor_identity_check($1, 'approved')", [v.profileId])),
        /invalid_result/,
      );
    },
  },
  {
    name: 'inputs: the service role gets the decrypted number and the session. Both are needed',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await assert.rejects(
        service(as, (c) => c.query('select * from public.vendor_identity_check_inputs($1)', [v.profileId])),
        /no_liveness_session/,
      );
      await service(as, (c) => c.query("select public.record_vendor_identity_liveness($1, 'sess-9')", [v.profileId]));
      const { rows } = await service(as, (c) =>
        c.query('select * from public.vendor_identity_check_inputs($1)', [v.profileId]),
      );
      assert.deepEqual(rows[0], { kind: 'nin', id_number: NIN, liveness_session_id: 'sess-9' });
    },
  },
  {
    name: 'inputs: refused when no ID number is saved',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await admin.query('delete from private.vendor_identity_numbers where vendor_profile_id = $1', [v.profileId]);
      await assert.rejects(
        service(as, (c) => c.query('select * from public.vendor_identity_check_inputs($1)', [v.profileId])),
        /no_identity_number/,
      );
    },
  },

  // --- Who may call what -----------------------------------------------------
  {
    name: 'a vendor and an anonymous caller cannot call any identity function',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      const calls = [
        'select public.record_vendor_identity_check($1, \'matched\')',
        'select * from public.vendor_identity_state($1)',
        'select * from public.vendor_identity_check_inputs($1)',
        'select public.record_vendor_identity_liveness($1, \'x\')',
      ];
      for (const caller of [{ role: 'authenticated', sub: v.userId }, { role: 'anon' }]) {
        for (const sql of calls) {
          await assert.rejects(
            as(caller, (c) => c.query(sql, [v.profileId])),
            /permission denied|not_authorised/,
            `${caller.role} should not run: ${sql}`,
          );
        }
      }
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'self_declared');
    },
  },
  {
    name: 'a vendor cannot write identity_check_status or status directly',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await assert.rejects(
        as({ role: 'authenticated', sub: v.userId }, (c) =>
          c.query("update public.vendor_profiles set identity_check_status = 'matched' where id = $1", [v.profileId]),
        ),
        /vendor_profile_locked/,
      );
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'self_declared');
    },
  },
  {
    name: 'a vendor cannot read the private tables',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      for (const table of ['private.vendor_identity_liveness', 'private.vendor_identity_numbers']) {
        await assert.rejects(
          as({ role: 'authenticated', sub: v.userId }, (c) => c.query(`select * from ${table}`)),
          /permission denied/,
        );
      }
    },
  },
  {
    name: 'a vendor can read their own check status, and only their own',
    async run({ admin, as }) {
      const mine = await createVendor(admin, as, { identityStatus: 'matched' });
      const other = await createVendor(admin, as);
      const { rows } = await as({ role: 'authenticated', sub: mine.userId }, (c) =>
        c.query('select id, identity_check_status from public.vendor_profiles'),
      );
      assert.deepEqual(rows, [{ id: mine.profileId, identity_check_status: 'matched' }]);
      assert.notEqual(other.profileId, mine.profileId);
    },
  },

  // --- What gets written down ------------------------------------------------
  {
    name: 'the audit row records the result and count, never the ID number',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      await service(as, (c) => c.query("select public.record_vendor_identity_liveness($1, 'sess-a')", [v.profileId]));
      await service(as, (c) => c.query("select public.record_vendor_identity_check($1, 'mismatch')", [v.profileId]));
      const { rows } = await admin.query(
        "select payload from public.audit_log where action = 'vendor_identity_checked' and record_id = $1::uuid",
        [v.profileId],
      );
      assert.equal(rows.length, 1);
      assert.deepEqual(rows[0].payload, { result: 'mismatch', status: 'mismatch', mismatches: 1 });
      assert.ok(!JSON.stringify(rows[0].payload).includes(NIN));
    },
  },
  {
    name: 'the status check constraint accepts the five statuses and nothing else',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      for (const status of ['self_declared', 'matched', 'mismatch', 'mismatch_final', 'manual']) {
        await setLocked(admin, 'update public.vendor_profiles set identity_check_status = $1 where id = $2', [
          status,
          v.profileId,
        ]);
      }
      await assert.rejects(
        setLocked(admin, "update public.vendor_profiles set identity_check_status = 'approved' where id = $1", [v.profileId]),
        /check constraint/,
      );
    },
  },
];
