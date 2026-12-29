/** Scenario 583: pages that read one kind of action do not read the whole audit log. */
import assert from 'node:assert/strict';

export const title = 'Admin history: a long audit log does not slow a page down';

export const tests = [
  {
    name: 'the history behind "Paying in parts" uses the index on the action, however long the log is',
    async run(ctx) {
      const db = ctx.admin;
      await db.query('begin');
      try {
        await db.query("insert into public.audit_log (actor, action, table_name, payload, created_at) select 'system', 'other_job', 'jobs', jsonb_build_object('n', i), now() - i * interval '1 second' from generate_series(1, 20000) i");
        await db.query('analyze public.audit_log');
        const { rows } = await db.query(`explain select a.created_at from public.audit_log a where a.action in ('staged_plan_saved', 'staged_categories_saved')
          or (a.action = 'feature_switch_changed' and a.payload->>'key' = 'staged_payout') order by a.created_at desc limit 20`);
        const plan = rows.map((r) => r['QUERY PLAN']).join('\n');
        assert.match(plan, /audit_log_action_idx/);
        assert.doesNotMatch(plan, /Seq Scan/);
      } finally {
        await db.query('rollback');
      }
    },
  },
];
