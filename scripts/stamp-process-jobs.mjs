// Writes the current git commit into supabase/functions/process-jobs/build-info.ts so ?health=1 can say what is live.
// Run it right before `supabase functions deploy process-jobs`. It refuses a dirty tree unless --allow-dirty.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const sha = git('rev-parse', '--short=12', 'HEAD');
const dirty = git('status', '--porcelain', '--', 'supabase/functions').length > 0;
if (dirty && !process.argv.includes('--allow-dirty')) {
  console.error('supabase/functions has uncommitted changes. Commit first, or pass --allow-dirty (the version then ends in -dirty).');
  process.exit(1);
}
const version = dirty ? `${sha}-dirty` : sha;
const file = join(root, 'supabase', 'functions', 'process-jobs', 'build-info.ts');
const next = readFileSync(file, 'utf8').replace(/BUILD_COMMIT = '[^']*'/, `BUILD_COMMIT = '${version}'`);
writeFileSync(file, next);
console.log(`process-jobs build-info.ts now says ${version}. Deploy, then run: git checkout -- supabase/functions/process-jobs/build-info.ts`);
