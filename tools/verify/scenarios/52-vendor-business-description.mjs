import assert from 'node:assert/strict';
import { createAdmin, createVendor } from '../helpers.mjs';

export const title = 'Vendor business description: saved by vendor, length-checked, visible in admin review';

export const tests = [
  {
    name: 'vendor saves a business description and admin_get_vendor returns it for every admin role',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      const ops = await createAdmin(admin, 'admin_operations');
      const readonly = await createAdmin(admin, 'admin_readonly');

      const bio = 'Licensed Lekki plumbing team with 8 years of residential leak and pipe repair.';
      await as({ role: 'authenticated', sub: v.userId }, (c) =>
        c.query('update public.vendor_profiles set business_description = $1 where id = $2', [
          bio,
          v.profileId,
        ]),
      );

      for (const reviewer of [ops, readonly]) {
        const { rows } = await as({ role: 'authenticated', sub: reviewer.userId }, (c) =>
          c.query('select public.admin_get_vendor($1) as detail', [v.profileId]),
        );
        assert.equal(rows[0].detail.business_description, bio);
      }
    },
  },
  {
    name: 'business description over 500 characters is rejected by the database',
    async run({ admin, as }) {
      const v = await createVendor(admin, as);
      const tooLong = 'a'.repeat(501);
      await assert.rejects(
        () =>
          as({ role: 'authenticated', sub: v.userId }, (c) =>
            c.query('update public.vendor_profiles set business_description = $1 where id = $2', [
              tooLong,
              v.profileId,
            ]),
          ),
        /vendor_profiles_business_description_len/,
      );
    },
  },
];
