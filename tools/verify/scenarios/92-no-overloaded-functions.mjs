/**
 * Scenario 92 — No ambiguous function overloads in public schema
 *
 * Root cause this guards against: service_apply_flutterwave_charge had two
 * signatures (6-arg real impl + 5-arg compat wrapper). PostgREST sends named
 * parameters and PostgreSQL threw "Could not choose the best candidate function
 * between..." (SQLSTATE 42725), dead-lettering every Flutterwave webhook job.
 *
 * Rule: every function in the public schema must have exactly ONE signature.
 * Intentional multi-signature overloads must be listed in ALLOWED_OVERLOADS.
 *
 * Also tests: job type handlers — every type enqueued anywhere in SQL or TS
 * must have a matching branch in process-jobs.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdmin } from '../helpers.mjs';

export const title = 'No ambiguous overloads + all job types handled';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');

// Functions intentionally overloaded (each must be justified below).
// Empty by default — add only after team review.
const ALLOWED_OVERLOADS = new Set([
  // none currently
]);

// All job types that are enqueued anywhere (SQL migrations + TS code).
// Add new types here when you add a new job kind.
const KNOWN_JOB_TYPES = [
  'webhook_event',
  'mission_tick',
  'mission_nudge',
  'mission_expire',
  'buyer_feedback_tick',
  'scan_vendor_document',
  'request_second_wave',
];

export const tests = [
  {
    name: 'no public function has more than one signature (overload check)',
    async run({ as }) {
      const admin = await createAdmin(as);
      const { rows } = await admin.query(`
        select p.proname as function_name, count(*) as overload_count
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.prokind = 'f'
        group by p.proname
        having count(*) > 1
        order by p.proname
      `);

      const violations = rows.filter((r) => !ALLOWED_OVERLOADS.has(r.function_name));
      assert.deepEqual(
        violations,
        [],
        `Ambiguous overloads found (PostgREST cannot resolve named-param calls):\n` +
          violations.map((r) => `  ${r.function_name}: ${r.overload_count} signatures`).join('\n') +
          `\nDrop the compat shim or add to ALLOWED_OVERLOADS with justification.`,
      );
    },
  },

  {
    name: 'process-jobs index.ts has a handler branch for every known job type',
    async run() {
      const src = readFileSync(
        join(repoRoot, 'supabase/functions/process-jobs/index.ts'),
        'utf8',
      );
      for (const jobType of KNOWN_JOB_TYPES) {
        assert.ok(
          src.includes(`'${jobType}'`),
          `process-jobs must have a handler for job type '${jobType}'`,
        );
      }
    },
  },

  {
    name: 'service_replay_dead_letter_job exists and is callable by service_role',
    async run({ as }) {
      const admin = await createAdmin(as);
      const { rows } = await admin.query(`
        select p.proname
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'service_replay_dead_letter_job'
      `);
      assert.ok(rows.length > 0, 'service_replay_dead_letter_job must exist in public schema');

      // Calling with a non-existent UUID must return ok:false gracefully.
      const { rows: result } = await as({ role: 'service_role' }, (c) =>
        c.query(`select service_replay_dead_letter_job('00000000-0000-0000-0000-000000000000')`),
      );
      const r = result[0]?.service_replay_dead_letter_job;
      assert.equal(r?.ok, false, 'unknown UUID must return {ok: false}');
      assert.equal(r?.reason, 'dead_letter_not_found');
    },
  },
];
