/**
 * The scan_case_photo job: a photo sent with a dispute or support message.
 * It can be opened only after the scanner says it is clean. If the scanner cannot answer, it is
 * "not scanned" and stays with AskAlert staff and its sender.
 * Never log names, paths or file contents here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { callVendorScanner, ScannerError, scanWithColdStart } from './vendor-scan-bundle.js';

type JobClient = ReturnType<typeof createClient>;

const BUCKET = 'case-evidence';

async function record(client: JobClient, photoId: string, status: 'clean' | 'rejected' | 'not_scanned'): Promise<void> {
  const { error } = await client.rpc('record_case_photo_scan', { p_photo_id: photoId, p_status: status });
  if (error) throw new Error('record_case_photo_scan_failed');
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

export async function runScanCasePhotoJob(
  client: JobClient,
  photoId: string,
  attempt: { number: number; max: number },
): Promise<{ state: 'clean' | 'rejected' | 'not_scanned' | 'skipped' }> {
  const { data: row, error: lookupError } = await client
    .from('case_attachments')
    .select('status, storage_path')
    .eq('id', photoId)
    .maybeSingle();
  if (lookupError) throw new Error('case_photo_lookup_failed');
  const photo = row as { status: string; storage_path: string } | null;
  if (!photo || photo.status !== 'scanning') return { state: 'skipped' };

  try {
    const endpoint = await scannerEndpoint(client);
    if (!endpoint) {
      await record(client, photoId, 'not_scanned');
      return { state: 'not_scanned' };
    }
    const { data, error } = await client.storage.from(BUCKET).download(photo.storage_path);
    if (error || !data) throw new Error('case_photo_download_failed');
    const bytes = new Uint8Array(await data.arrayBuffer());
    const reply = await scanWithColdStart({
      scan: (timeoutMs: number) => callVendorScanner({ endpoint, bytes, fetchFn: fetch, timeoutMs }),
      sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
    });
    const state = reply.clean ? 'clean' : 'rejected';
    await record(client, photoId, state);
    return { state };
  } catch (error) {
    // The scanner was already retried; anything else is tried again by the queue.
    if (!(error instanceof ScannerError) && attempt.number < attempt.max) throw error;
    await record(client, photoId, 'not_scanned');
    return { state: 'not_scanned' };
  }
}
