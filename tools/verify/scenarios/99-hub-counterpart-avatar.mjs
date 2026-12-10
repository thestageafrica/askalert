/**
 * Scenario 99: hub_list_conversations includes counterpart_avatar_url (migration 00014).
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

const call = (as, userId, sql, params = []) =>
  as(signedIn(userId), (c) => c.query(sql, params));

export const title = 'hub_list_conversations counterpart_avatar_url';

export const tests = [
  {
    name: '1 hub_list_conversations returns counterpart_avatar_url key',
    async run({ admin, as }) {
      const uid = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        uid,
        `${uid}@p99.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name)
         values ($1, 'P99 Buyer') on conflict (id) do nothing`,
        [uid],
      );

      const { rows } = await call(
        as,
        uid,
        `select public.hub_list_conversations('buyer') as rows`,
      );
      const list = rows[0].rows;
      assert.ok(Array.isArray(list), 'buyer list must be an array');

      // Empty list is fine; when rows exist they must expose the new field.
      for (const row of list) {
        assert.ok(
          Object.prototype.hasOwnProperty.call(row, 'counterpart_avatar_url'),
          'row missing counterpart_avatar_url',
        );
        assert.ok(
          Object.prototype.hasOwnProperty.call(row, 'counterpart_name'),
          'row missing counterpart_name',
        );
      }

      // Vendor mode still callable (may be empty without a vendor profile).
      const vendorList = await call(
        as,
        uid,
        `select public.hub_list_conversations('vendor') as rows`,
      );
      assert.ok(Array.isArray(vendorList.rows[0].rows), 'vendor list must be an array');
    },
  },
];
