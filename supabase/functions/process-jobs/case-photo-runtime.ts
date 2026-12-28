/**
 * The scan_case_photo job: a photo sent with a dispute or support message, or in a buyer or vendor chat.
 * It can be opened only after the scanner says it is clean. If the scanner cannot answer, it is
 * "not scanned" and stays with AskAlert staff and its sender.
 * Never log names, paths or file contents here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { cleanThumb, photoKind, stripJpegMetadata } from './chat-photo-bytes.ts';
import { callVendorScanner, ScannerError, scanWithColdStart } from './vendor-scan-bundle.js';

type JobClient = ReturnType<typeof createClient>;

type Source = { table: 'case_attachments' | 'chat_attachments'; bucket: string; record: string };
const CASE: Source = { table: 'case_attachments', bucket: 'case-evidence', record: 'record_case_photo_scan' };
const CHAT: Source = { table: 'chat_attachments', bucket: 'chat-media', record: 'record_chat_photo_scan' };

async function record(client: JobClient, source: Source, photoId: string, status: 'clean' | 'rejected' | 'not_scanned'): Promise<void> {
  const { error } = await client.rpc(source.record, { p_photo_id: photoId, p_status: status });
  if (error) throw new Error('record_photo_scan_failed');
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

/** False when the file is not the picture it claims to be. Location and camera data are taken out in place. */
async function cleanChatPhoto(client: JobClient, path: string): Promise<boolean> {
  const bucket = client.storage.from(CHAT.bucket);
  const { data, error } = await bucket.download(path);
  if (error || !data) throw new Error('chat_photo_download_failed');
  const bytes = new Uint8Array(await data.arrayBuffer());
  const kind = photoKind(bytes);
  if (!kind || !path.endsWith(kind === 'jpeg' ? '.jpg' : '.' + kind)) return false;
  if (kind !== 'jpeg') return true;
  const stripped = stripJpegMetadata(bytes);
  if (!stripped) return false;
  if (stripped !== bytes) {
    const saved = await bucket.upload(path, stripped, { contentType: 'image/jpeg', upsert: true });
    if (saved.error) throw new Error('chat_photo_save_failed');
  }
  return true;
}

const viaScanner = (endpoint: { url: string; token: string }, bytes: Uint8Array) =>
  scanWithColdStart({
    scan: (timeoutMs: number) => callVendorScanner({ endpoint, bytes, fetchFn: fetch, timeoutMs }),
    sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  });

async function recordThumb(client: JobClient, photoId: string, status: 'clean' | 'not_scanned' | 'refused'): Promise<void> {
  const { error } = await client.rpc('record_chat_thumb_scan', { p_photo_id: photoId, p_status: status });
  if (error) throw new Error('record_thumb_scan_failed');
}

/**
 * The small picture kept next to a chat photo gets the same checks. One that is not a small JPEG is left out and the
 * photo is shown instead. False only when the scanner refuses it: then the photo goes too.
 */
async function checkThumb(client: JobClient, photoId: string, path: string, endpoint: { url: string; token: string }): Promise<boolean> {
  const bucket = client.storage.from(CHAT.bucket);
  const { data, error } = await bucket.download(path);
  if (error || !data) throw new Error('chat_thumb_download_failed');
  const bytes = new Uint8Array(await data.arrayBuffer());
  const cleaned = cleanThumb(bytes);
  if (!cleaned) {
    await recordThumb(client, photoId, 'refused');
    return true;
  }
  if (cleaned !== bytes) {
    const saved = await bucket.upload(path, cleaned, { contentType: 'image/jpeg', upsert: true });
    if (saved.error) throw new Error('chat_thumb_save_failed');
  }
  const { clean } = await viaScanner(endpoint, cleaned);
  await recordThumb(client, photoId, clean ? 'clean' : 'refused');
  return clean;
}

export async function runScanCasePhotoJob(
  client: JobClient,
  photoId: string,
  attempt: { number: number; max: number },
): Promise<{ state: 'clean' | 'rejected' | 'not_scanned' | 'skipped' }> {
  let source = CASE;
  let { data: row, error: lookupError } = await client
    .from(source.table)
    .select('status, storage_path')
    .eq('id', photoId)
    .maybeSingle();
  if (lookupError) throw new Error('case_photo_lookup_failed');
  if (!row) {
    source = CHAT;
    ({ data: row, error: lookupError } = await client.from(source.table).select('status, storage_path, thumb_path, thumb_status').eq('id', photoId).maybeSingle());
    if (lookupError) throw new Error('chat_photo_lookup_failed');
  }
  const photo = row as { status: string; storage_path: string; thumb_path?: string | null; thumb_status?: string } | null;
  if (!photo || photo.status !== 'scanning') return { state: 'skipped' };
  if (source === CHAT && !(await cleanChatPhoto(client, photo.storage_path))) {
    await record(client, source, photoId, 'rejected');
    return { state: 'rejected' };
  }

  const hasThumb = source === CHAT && photo.thumb_status === 'scanning' && Boolean(photo.thumb_path);
  try {
    const endpoint = await scannerEndpoint(client);
    if (!endpoint) {
      if (hasThumb) await recordThumb(client, photoId, 'not_scanned');
      await record(client, source, photoId, 'not_scanned');
      return { state: 'not_scanned' };
    }
    if (hasThumb && !(await checkThumb(client, photoId, photo.thumb_path!, endpoint))) {
      await record(client, source, photoId, 'rejected');
      return { state: 'rejected' };
    }
    const { data, error } = await client.storage.from(source.bucket).download(photo.storage_path);
    if (error || !data) throw new Error('case_photo_download_failed');
    const bytes = new Uint8Array(await data.arrayBuffer());
    const reply = await viaScanner(endpoint, bytes);
    const state = reply.clean ? 'clean' : 'rejected';
    await record(client, source, photoId, state);
    return { state };
  } catch (error) {
    // The scanner was already retried; anything else is tried again by the queue.
    if (!(error instanceof ScannerError) && attempt.number < attempt.max) throw error;
    if (hasThumb) await recordThumb(client, photoId, 'not_scanned');
    await record(client, source, photoId, 'not_scanned');
    return { state: 'not_scanned' };
  }
}
