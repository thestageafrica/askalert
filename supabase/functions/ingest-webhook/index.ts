/**
 * Receives events forwarded by apps/edge-webhooks.
 * Checks shared secret, dedupes event ids, enqueues jobs. No business logic yet.
 * The handling is in ../_shared/webhook-ingest.ts, which the tests run against stubs.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { handleIngest, ingestLimits, type IngestClient } from '../_shared/webhook-ingest.ts';

const limits = ingestLimits();

Deno.serve((request) => {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const client =
    supabaseUrl && serviceKey
      ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
      : null;

  return handleIngest(request, {
    sharedSecret: Deno.env.get('WEBHOOK_SHARED_SECRET') ?? '',
    client: client as unknown as IngestClient | null,
    limits,
    // Cron is once per minute; kick process-jobs immediately so inbound lands fast.
    kick: (jobId) => {
      const processUrl = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/process-jobs`;
      void fetch(processUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
        },
        body: JSON.stringify({ source: 'ingest_kick', jobId }),
      }).catch(() => {
        /* cron remains the safety net */
      });
    },
  });
});
