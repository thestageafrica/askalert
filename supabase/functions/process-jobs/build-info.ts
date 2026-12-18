/**
 * The commit this function was built from. `node scripts/stamp-process-jobs.mjs` writes the real value
 * just before `supabase functions deploy process-jobs`; "dev" means it was deployed without stamping.
 * Shown by process-jobs?health=1 as `version`. It holds no secret.
 */
export const BUILD_COMMIT = 'dev';
