import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

/**
 * A job that is enqueued but has no branch in the process-jobs dispatcher dies as unknown_job_type.
 * That happened to request_nudge and request_escalate. This test reads the migrations and the functions and fails
 * when the two sides drift apart, so it cannot happen again after a future migration.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const migrationsDir = join(root, 'supabase', 'migrations');
const functionsDir = join(root, 'supabase', 'functions');

const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

/** Job types enqueued in SQL: every enqueue_job( or pgmq.send( call, and the 'type' it carries. */
let migrationScan: Map<string, string[]> | null = null;
function enqueuedInMigrations(): Map<string, string[]> {
  if (migrationScan) return migrationScan;
  const found = new Map<string, string[]>();
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'))) {
    const sql = read(join(migrationsDir, file));
    for (const call of sql.matchAll(/(?:enqueue_job|pgmq\.send)\s*\(/g)) {
      const window = sql.slice(call.index, call.index + 500);
      // Stop at the end of the statement so a neighbouring call is not read as this one.
      const statement = window.split(/\)\s*;/)[0] ?? window;
      const type = /'type'\s*,\s*'([a-z_]+)'/.exec(statement)?.[1] ?? /"type"\s*:\s*"([a-z_]+)"/.exec(statement)?.[1];
      if (type) found.set(type, [...(found.get(type) ?? []), file]);
    }
  }
  migrationScan = found;
  return found;
}

/** Job types enqueued from edge functions: an enqueue_job rpc whose payload names a type. */
let functionScan: Set<string> | null = null;
function enqueuedInFunctions(): Set<string> {
  if (functionScan) return functionScan;
  const found = new Set<string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.ts$/.test(entry.name)) {
        const ts = read(full);
        for (const call of ts.matchAll(/rpc\(\s*'enqueue_job'/g)) {
          const type = /type:\s*'([a-z_]+)'/.exec(ts.slice(Math.max(0, call.index - 400), call.index + 300))?.[1];
          if (type) found.add(type);
        }
      }
    }
  };
  walk(functionsDir);
  functionScan = found;
  return found;
}

function dispatcherBranches(): Set<string> {
  const src = read(join(functionsDir, 'process-jobs', 'index.ts'));
  return new Set([...src.matchAll(/jobType === '([a-z_]+)'/g)].map((m) => m[1]!));
}

function declaredHandled(): string[] {
  const src = read(join(functionsDir, 'process-jobs', 'job-types.ts'));
  const block = /HANDLED_JOB_TYPES = \[([\s\S]*?)\] as const/.exec(src)?.[1] ?? '';
  return [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
}

/**
 * Handled, but enqueued by something this test cannot read: a pg_cron schedule, an admin tool or another function.
 * Keep this list short and say who enqueues each one.
 */
const ENQUEUED_ELSEWHERE: Record<string, string> = {
  mission_tick: 'process_mission_job re-enqueues its own ticks',
  mission_nudge: 'process_mission_job',
  buyer_feedback_tick: 'a pg_cron schedule',
};

// The first scan reads a few hundred migrations; a slow disk needs more than the default 5 seconds.
vi.setConfig({ testTimeout: 60_000 });

describe('job types: what is enqueued is what the dispatcher handles', () => {
  const handled = new Set(declaredHandled());

  it('finds the enqueue calls it is meant to guard (not an empty scan)', () => {
    const sql = enqueuedInMigrations();
    for (const known of ['mission_expire', 'request_nudge', 'request_escalate', 'request_second_wave', 'scan_vendor_document', 'process_avatar']) {
      expect([...sql.keys()], known).toContain(known);
    }
    expect([...enqueuedInFunctions()]).toContain('webhook_event');
    expect(handled.size).toBeGreaterThan(8);
  });

  it('every job type a migration enqueues has a handler in the dispatcher', () => {
    const missing = [...enqueuedInMigrations()].filter(([type]) => !handled.has(type)).map(([type, files]) => `${type} (${files[0]})`);
    expect(missing, `enqueued with no handler: ${missing.join(', ')}`).toEqual([]);
  });

  it('every job type an edge function enqueues has a handler in the dispatcher', () => {
    const missing = [...enqueuedInFunctions()].filter((type) => !handled.has(type));
    expect(missing).toEqual([]);
  });

  it('job-types.ts and the dispatcher branches list the same types', () => {
    const branches = dispatcherBranches();
    expect([...handled].filter((type) => !branches.has(type)), 'listed but no branch').toEqual([]);
    expect([...branches].filter((type) => !handled.has(type)), 'a branch missing from the list').toEqual([]);
  });

  it('every handled type is enqueued somewhere, or named as enqueued elsewhere', () => {
    const enqueued = new Set([...enqueuedInMigrations().keys(), ...enqueuedInFunctions()]);
    const orphans = [...handled].filter((type) => !enqueued.has(type) && !(type in ENQUEUED_ELSEWHERE));
    expect(orphans, `handled but never enqueued: ${orphans.join(', ')}`).toEqual([]);
  });

  it('would catch the original bug: a type with no handler is reported', () => {
    const pretend = new Map<string, string[]>([['request_nudge', ['x.sql']], ['brand_new_type', ['y.sql']]]);
    const handledWithoutNudge = new Set([...handled].filter((type) => type !== 'request_nudge'));
    const missing = [...pretend.keys()].filter((type) => !handledWithoutNudge.has(type));
    expect(missing).toEqual(['request_nudge', 'brand_new_type']);
  });
});

describe('process-jobs reports what it is and fails loudly', () => {
  const index = read(join(functionsDir, 'process-jobs', 'index.ts'));
  const deliveries = read(join(functionsDir, 'process-jobs', 'buyer-deliveries.ts'));

  it('an unknown job type is logged by name, raises an alert and is kept, never dead-lettered for that reason', () => {
    const block = /if \(code === 'unknown_job_type'\) \{([\s\S]*?)\n        \}\n        if \(attempts >= MAX_ATTEMPTS\)/.exec(index)?.[1] ?? '';
    expect(block).toContain("event: 'unknown_job_type'");
    expect(block).toContain("raiseJobAlert(client, 'askalert_jobs', 'unknown_job_type')");
    expect(block).toContain('extend_askalert_job');
    expect(block).toContain('continue;');
    expect(block).not.toContain('dead_letter_askalert_job');
  });

  it('a claim failure and a drain error raise an alert with the queue name and error code only', () => {
    expect(deliveries).toContain("raiseJobAlert(client, 'buyer_update_deliveries', 'claim_failed')");
    expect(deliveries).toContain("raiseJobAlert(client, 'buyer_update_deliveries', 'drain_error')");
    expect(index).toContain("raiseJobAlert(client, 'buyer_update_deliveries', 'drain_error')");
    const alert = read(join(functionsDir, 'process-jobs', 'job-alert.ts'));
    expect(alert).toContain('p_queue');
    expect(alert).toContain('p_code');
    const alertCode = alert.split('\n').filter((line) => !/^\s*(\/\*|\*|\/\/)/.test(line)).join('\n');
    expect(alertCode).not.toMatch(/payload|message|phone|body/);
  });

  it('the health response carries the build version and the job types it handles, and the build info has no secret', () => {
    expect([...index.matchAll(/version: BUILD_COMMIT/g)]).toHaveLength(2);
    expect(index).toContain('jobTypes: HANDLED_JOB_TYPES');
    const info = read(join(functionsDir, 'process-jobs', 'build-info.ts'));
    expect(info).toMatch(/BUILD_COMMIT = '[a-z0-9-]+'/);
    expect(info.split('\n').filter((line) => line.startsWith('export'))).toHaveLength(1);
    expect(read(join(root, 'scripts', 'stamp-process-jobs.mjs'))).toContain('build-info.ts');
  });
});
