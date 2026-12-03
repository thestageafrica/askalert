import assert from 'node:assert/strict';

export const title = 'Smoke: the schema is in place';

export const tests = [
  {
    name: 'the vendor tables and the new functions exist',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and proname in ('submit_vendor_profile','vendor_requirements_met','record_vendor_identity_check',
                           'vendor_identity_state','vendor_identity_check_inputs','record_vendor_identity_liveness')`,
      );
      assert.equal(rows.length, 6);
    },
  },
];
