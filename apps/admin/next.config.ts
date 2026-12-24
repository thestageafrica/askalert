import { createRequire } from 'node:module';
import type { NextConfig } from 'next';

const require = createRequire(import.meta.url);
const { loadMonorepoEnv } = require('./load-monorepo-env.cjs') as {
  loadMonorepoEnv: (appDir: string) => void;
};
const { assertProductionEnv } = require('./assert-production-env.cjs') as {
  assertProductionEnv: () => void;
};
loadMonorepoEnv(__dirname);
// Only enforce during `next build`, as apps/web does: `next lint` also loads this file, with NODE_ENV=production and no
// Supabase settings in CI.
if (process.argv.includes('build')) {
  assertProductionEnv();
}

const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  transpilePackages: [
    '@askalert/ui',
    '@askalert/payments',
    '@askalert/category-engine',
    '@askalert/catalog',
    '@askalert/conversation',
    '@askalert/geo',
    '@askalert/core',
    '@askalert/db',
  ],
  poweredByHeader: false,
};

export default nextConfig;
