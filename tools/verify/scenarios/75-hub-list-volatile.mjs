import assert from 'node:assert/strict';

export const title = 'Hub list RPC is VOLATILE (POST-safe for supabase-js)';

export const tests = [
  {
    name: 'conversation_list_for_me is VOLATILE',
    async run({ admin }) {
      const row = await admin.query(
        `select p.provolatile
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname = 'conversation_list_for_me'
            and pg_get_function_identity_arguments(p.oid) = ''`,
      );
      assert.equal(row.rows[0]?.provolatile, 'v');
    },
  },
];
