/**
 * The scan_visit_photo and delete_visit_photo jobs (Prompt 137).
 * While the scanner is on, a photo reaches the buyer only after it says the file is clean. The job
 * waits for a stopped scanner to start; if it still cannot answer, the photo is "not scanned" and
 * stays with AskAlert staff.
 * Never log names, paths or file contents here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { callVendorScanner, ScannerError, scanWithColdStart } from './vendor-scan-bundle.js';

type JobClient = ReturnType<typeof createClient>;

const BUCKET = 'visit-photos';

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

async function recordNotScanned(client: JobClient, checkId: string, reason: string): Promise<void> {
  const { error } = await client.rpc('record_visit_photo_not_scanned', { p_check_id: checkId, p_reason: reason });
  if (error) throw new Error('record_visit_photo_not_scanned_failed');
}

export async function runScanVisitPhotoJob(
  client: JobClient,
  checkId: string,
  attempt: { number: number; max: number },
): Promise<{ state: 'clean' | 'rejected' | 'not_scanned' | 'skipped' }> {
  const check = await loadCheck(client, checkId);
  if (!check || check.status !== 'scanning') return { state: 'skipped' };

  try {
    const endpoint = await scannerEndpoint(client);
    if (!endpoint) {
      await recordNotScanned(client, checkId, 'scanner_not_set_up');
      return { state: 'not_scanned' };
    }
    const { data, error } = await client.storage.from(BUCKET).download(check.storage_path);
    if (error || !data) throw new Error('visit_photo_download_failed');
    const bytes = new Uint8Array(await data.arrayBuffer());
    const reply = await scanWithColdStart({
      scan: (timeoutMs: number) => callVendorScanner({ endpoint, bytes, fetchFn: fetch, timeoutMs }),
      sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
    });
    await record(client, checkId, reply.clean);
    return { state: reply.clean ? 'clean' : 'rejected' };
  } catch (error) {
    // The scanner was already retried; anything else is tried again by the queue.
    const scannerGaveUp = error instanceof ScannerError;
    if (!scannerGaveUp && attempt.number < attempt.max) throw error;
    await recordNotScanned(client, checkId, scannerGaveUp ? String((error as { reason?: unknown }).reason) : 'scanner_error');
    return { state: 'not_scanned' };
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
