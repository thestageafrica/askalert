import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Vendor-facing code never reads or shows the buyer's budget. A new mention here is a leak until shown otherwise. */
const repo = join(__dirname, '..', '..', '..', '..', '..');
const roots = [
  'apps/web/src/components/vendor',
  'apps/web/src/lib/vendor',
  'apps/web/src/app/vendor',
  'packages/conversation/src/lead-card.ts',
  'supabase/functions/process-jobs/vendor-alert-deliveries.ts',
  'supabase/functions/process-jobs/booking-deliveries.ts',
  'packages/channels/src/whatsapp/vendor-lead-delivery.ts',
];

const files = (path: string): string[] =>
  statSync(path).isDirectory()
    ? readdirSync(path).flatMap((name) => files(join(path, name)))
    : /\.tsx?$/.test(path) && !/\.test\./.test(path)
      ? [path]
      : [];

describe('the buyer budget and vendor-facing code', () => {
  it('has no budget or ceiling anywhere a vendor is served', () => {
    const scanned = roots.flatMap((root) => files(join(repo, root)));
    expect(scanned.length).toBeGreaterThan(20);
    const offenders = scanned.filter((file) => /budget|ceiling/i.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
