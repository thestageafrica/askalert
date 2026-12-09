/**
 * Fail production builds that would ship without Supabase credentials.
 * Loaded from next.config after env files are applied.
 */
function assertProductionEnv() {
  if (process.env.NODE_ENV !== 'production') {
    return;
  }

  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  if (!url || !/^https:\/\//i.test(url)) {
    throw new Error(
      `NEXT_PUBLIC_SUPABASE_URL must be an https URL for production builds. Got: ${url || '(empty)'}`,
    );
  }

  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (!anonKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is missing. Set it before a production build.');
  }
}

module.exports = { assertProductionEnv };
