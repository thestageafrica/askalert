/**
 * The scan_visit_photo and delete_visit_photo jobs (Prompt 137).
 * A photo reaches the buyer only after the virus scanner says it is clean. If the scanner cannot
 * answer on the last attempt, the vendor is asked to take it again; an unscanned file is never shown.
 * Never log names, paths or file contents here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { callVendorScanner } from './vendor-scan-bundle.js';

type JobClient = ReturnType<typeof createClient>;

const BUCKET = 'visit-photos';
const SCAN_TIMEOUT_MS = 20_000;

async function loadCheck(client: JobClient, checkId: string) {
  const { data, error } = await client
    .from('visit_safety_checks')
    .select('id, status, storage_path')
    .eq('id', checkId)
    .maybeSingle();
  if (error) throw new Error('visit_photo_lookup_failed');
  return data as { id: string; status: string; storage_path: string } | null;
}

async function scannerEndpoint(client: JobClient): Promise<{ url: string; token: string } | null> {
  const token = (Deno.env.get('VENDOR_SCANNER_TOKEN') ?? '').trim();
  if (!token) return null;
  const { data, error } = await client
    .from('app_runtime_config')
    .select('value')
    .eq('key', 'vendor_scanner_url')
    .maybeSingle();
  if (error) throw new Error('config_lookup_failed');
  const url = String((data as { value?: unknown } | null)?.value ?? '').trim();
  return url ? { url, token } : null;
}

async function record(client: JobClient, checkId: string, clean: boolean): Promise<void> {
  const { error } = await client.rpc('record_visit_photo_scan', { p_check_id: checkId, p_clean: clean });
  if (error) throw new Error('record_visit_photo_scan_failed');
}

export async function runScanVisitPhotoJob(
  client: JobClient,
  checkId: string,
  attempt: { number: number; max: number },
): Promise<{ state: 'clean' | 'rejected' | 'skipped' }> {
  const check = await loadCheck(client, checkId);
  if (!check || check.status !== 'scanning') return { state: 'skipped' };

  try {
    const endpoint = await scannerEndpoint(client);
    if (!endpoint) throw new Error('scanner_not_set_up');
    const { data, error } = await client.storage.from(BUCKET).download(check.storage_path);
    if (error || !data) throw new Error('visit_photo_download_failed');
    const reply = await callVendorScanner({
      endpoint,
      bytes: new Uint8Array(await data.arrayBuffer()),
      fetchFn: fetch,
      timeoutMs: SCAN_TIMEOUT_MS,
    });
    await record(client, checkId, reply.clean);
    return { state: reply.clean ? 'clean' : 'rejected' };
  } catch (error) {
    if (attempt.number < attempt.max) throw error;
    await record(client, checkId, false);
    return { state: 'rejected' };
  }
}

/** Removes the file and marks the row. The row stays as the record that a photo was sent. */
export async function runDeleteVisitPhotoJob(client: JobClient, checkId: string): Promise<void> {
  const check = await loadCheck(client, checkId);
  if (!check) return;
  const { error } = await client.storage.from(BUCKET).remove([check.storage_path]);
  if (error) throw new Error('visit_photo_delete_failed');
  const { error: markError } = await client
    .from('visit_safety_checks')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', checkId);
  if (markError) throw new Error('visit_photo_mark_failed');
}
