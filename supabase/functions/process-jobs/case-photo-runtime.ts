/**
 * The scan_case_photo job: a photo sent with a dispute or support message, a photo or voice note in a buyer and vendor
 * chat, a photo sent with a request, a vendor's work photo, or an Ivy Club picture. It can be opened only after the scanner says it is clean. If the scanner cannot
 * answer, it is "not scanned" and stays with AskAlert staff and its sender. This says what was found; the database
 * decides who may see it.
 * Never log names, paths or file contents here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { cleanThumb } from './chat-photo-bytes.ts';
import { createWhatsAppMediaRuntime, loadMediaConfig } from './media-runtime.ts';
import { callVendorScanner, drawPhoto, ScannerError, scanWithColdStart } from './vendor-scan-bundle.js';
import { checkChatMedia } from './whatsapp-bundle.js';

type JobClient = ReturnType<typeof createClient>;

type Endpoint = { url: string; token: string };
type Status = 'clean' | 'rejected' | 'not_scanned';
const CASE_BUCKET = 'case-evidence';
const CHAT_BUCKET = 'chat-media';
const CLUB_BUCKET = 'club-media';
const WORK_BUCKET = 'vendor-portfolio';

async function recordCase(client: JobClient, photoId: string, status: Status): Promise<void> {
  const { error } = await client.rpc('record_case_photo_scan', { p_photo_id: photoId, p_status: status });
  if (error) throw new Error('record_photo_scan_failed');
}

async function scannerEndpoint(client: JobClient): Promise<Endpoint | null> {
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

const waiting = {
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};
const viaScanner = (endpoint: Endpoint, bytes: Uint8Array) =>
  scanWithColdStart({ ...waiting, scan: (timeoutMs: number) => callVendorScanner({ endpoint, bytes, fetchFn: fetch, timeoutMs }) });

/** The scanner service draws the photo again, makes the small copy and looks for a QR code. Null finding: it could not. */
async function look(client: JobClient, bytes: Uint8Array) {
  const unknown = { hasQr: null, textFlagged: null };
  try {
    const endpoint = await scannerEndpoint(client);
    if (!endpoint) return unknown;
    const drawn = await scanWithColdStart({ ...waiting, budgetMs: 60_000, scan: (timeoutMs: number) => drawPhoto({ endpoint, bytes, fetchFn: fetch, timeoutMs }) });
    // Nothing reads the words in a photo yet (switch chat_image_text_check, off).
    return drawn ? { hasQr: drawn.hasQr, textFlagged: null, redrawn: { bytes: drawn.image, mimeType: drawn.mimeType }, thumb: drawn.thumb } : unknown;
  } catch (error) {
    if (!(error instanceof ScannerError)) throw error;
    return unknown;
  }
}

async function recordThumb(client: JobClient, photoId: string, status: 'clean' | 'not_scanned' | 'refused'): Promise<void> {
  const { error } = await client.rpc('record_chat_thumb_scan', { p_photo_id: photoId, p_status: status });
  if (error) throw new Error('record_thumb_scan_failed');
}

/**
 * The small picture kept next to a chat photo gets the same checks. One that is not a small JPEG is left out and the
 * photo is shown instead. False only when the scanner refuses it: then the photo goes too.
 */
async function checkThumb(client: JobClient, photoId: string, path: string, endpoint: Endpoint): Promise<boolean> {
  const bucket = client.storage.from(CHAT_BUCKET);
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

type ChatFile = {
  bucket: string;
  kind: 'image' | 'voice';
  path: string;
  mimeType: string | null;
  identityId: string | null;
  userId: string | null;
  thumbPath: string | null;
};

/** The checks a chat file and a request photo share. A thrown error means: try again later. */
async function check(client: JobClient, id: string, file: ChatFile, last: boolean) {
  const bucket = client.storage.from(file.bucket);
  const [{ data: settings }, { data: textSwitch }] = await Promise.all([
    client.rpc('service_media_settings'),
    client.from('feature_switches').select('enabled').eq('key', 'chat_image_text_check').maybeSingle(),
  ]);
  return checkChatMedia({
    async load() {
      const { data, error } = await bucket.download(file.path);
      if (error || !data) throw new Error('chat_media_download_failed');
      return new Uint8Array(await data.arrayBuffer());
    },
    async save(bytes: Uint8Array, mimeType: string) {
      const { error } = await bucket.upload(file.path, bytes, { contentType: mimeType, upsert: true });
      if (error) throw new Error('chat_media_save_failed');
    },
    // Without this record the photo is never sent to WhatsApp as a picture; everything else goes on.
    async savedCopy(bytes: number) {
      if (file.bucket !== CHAT_BUCKET) return;
      const { error } = await client.rpc('record_chat_photo_copy', { p_id: id, p_bytes: bytes });
      if (error) console.log(JSON.stringify({ event: 'photo_copy_not_recorded', code: error.code ?? 'unknown' }));
    },
    async scan(bytes: Uint8Array) {
      try {
        const endpoint = await scannerEndpoint(client);
        if (!endpoint) return null;
        if (file.thumbPath && !(await checkThumb(client, id, file.thumbPath, endpoint))) return false;
        return Boolean((await viaScanner(endpoint, bytes)).clean);
      } catch (error) {
        // The scanner was already retried; anything else is tried again by the queue.
        if (!(error instanceof ScannerError) && !last) throw error;
        return null;
      }
    },
    async saveThumb(bytes: Uint8Array) {
      const path = file.path.replace(/\.[a-z0-9]+$/i, '_small.jpg');
      const { error } = await bucket.upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
      if (error) throw new Error('photo_thumb_save_failed');
      const saved = await client.rpc('record_photo_thumb', { p_id: id, p_path: path });
      if (saved.error) throw new Error('record_photo_thumb_failed');
    },
    inspector: { inspect: ({ bytes }: { bytes: Uint8Array }) => look(client, bytes) },
    async transcribe(bytes: Uint8Array, mimeType: string) {
      const runtime = createWhatsAppMediaRuntime(
        client as never,
        { accessToken: '', graphVersion: '', phoneNumberId: '' },
        async () => null,
        await loadMediaConfig(client as never),
      );
      try {
        return await runtime.transcribeChat({ identityId: file.identityId ?? id, userId: file.userId, mediaKey: id, bytes, mimeType });
      } catch (error) {
        if (!last) throw error;
        return { text: null, seconds: null };
      }
    },
  }, {
    kind: file.kind,
    mimeType: file.mimeType,
    maxSeconds: Number((settings as Record<string, unknown> | null)?.voice_note_seconds ?? 60),
    readText: (textSwitch as { enabled?: unknown } | null)?.enabled === true,
  });
}

type ChatRow = {
  status: string; kind: 'image' | 'voice'; storage_path: string; mime_type: string | null; identity_id: string | null;
  uploader_user_id: string | null; thumb_path: string | null; thumb_status: string | null;
};
type RequestPhotoRow = { media_kind: string; uploaded_by: string | null; check_status: string | null; storage_bucket: string | null; storage_path: string | null; mime_type: string | null };

async function runChat(client: JobClient, id: string, last: boolean): Promise<Status | 'skipped' | null> {
  const { data, error } = await client
    .from('chat_attachments')
    .select('status, kind, storage_path, mime_type, identity_id, uploader_user_id, thumb_path, thumb_status')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error('chat_photo_lookup_failed');
  const row = data as ChatRow | null;
  if (!row) return null;
  if (row.status !== 'scanning') return 'skipped';
  const hasThumb = row.thumb_status === 'scanning' && Boolean(row.thumb_path);
  const found = await check(client, id, {
    bucket: CHAT_BUCKET, kind: row.kind, path: row.storage_path, mimeType: row.mime_type,
    identityId: row.identity_id, userId: row.uploader_user_id, thumbPath: hasThumb ? row.thumb_path : null,
  }, last);
  if (hasThumb && found.status === 'not_scanned') await recordThumb(client, id, 'not_scanned');
  const { error: recordError } = await client.rpc('record_chat_media_check', {
    p_id: id, p_status: found.status, p_reason: found.reason ?? null, p_qr: found.hasQr ?? null, p_text_flagged: found.textFlagged ?? null,
    p_transcript: found.transcript ?? null, p_seconds: found.seconds ?? null,
  });
  if (recordError) throw new Error('record_chat_media_failed');
  return found.status as Status;
}

/** A photo on a request, or a voice note the buyer recorded in the app to be written out. */
async function runRequestPhoto(client: JobClient, id: string, last: boolean): Promise<Status | 'skipped'> {
  const { data, error } = await client.from('message_media').select('media_kind, uploaded_by, check_status, storage_bucket, storage_path, mime_type').eq('id', id).maybeSingle();
  if (error) throw new Error('request_photo_lookup_failed');
  const row = data as RequestPhotoRow | null;
  if (!row || row.check_status !== 'scanning' || !row.storage_path) return 'skipped';
  const voice = row.media_kind === 'audio';
  const found = await check(client, id, {
    bucket: row.storage_bucket ?? 'message-media', kind: voice ? 'voice' : 'image', path: row.storage_path, mimeType: row.mime_type,
    identityId: null, userId: voice ? row.uploaded_by : null, thumbPath: null,
  }, last);
  if (voice) {
    const { error: voiceError } = await client.rpc('record_request_voice', {
      p_id: id, p_status: found.status, p_transcript: found.transcript ?? null, p_reason: found.reason ?? null,
    });
    if (voiceError) throw new Error('record_request_voice_failed');
    return found.status as Status;
  }
  const { error: recordError } = await client.rpc('record_request_photo_check', {
    p_id: id, p_status: found.status, p_qr: found.hasQr ?? null, p_text_flagged: found.textFlagged ?? null,
  });
  if (recordError) throw new Error('record_request_photo_failed');
  return found.status as Status;
}

/** A picture kept in a table of its own: an Ivy Club one, or a vendor's work photo. Null when the ID is not one. */
async function runPicture(client: JobClient, table: 'club_images' | 'vendor_portfolio', bucket: string, record: string, id: string, last: boolean): Promise<Status | 'skipped' | null> {
  const { data, error } = await client.from(table).select('status, storage_path, removed_at').eq('id', id).maybeSingle();
  if (error) throw new Error('picture_lookup_failed');
  const row = data as { status: string; storage_path: string; removed_at: string | null } | null;
  if (!row) return null;
  if (row.status !== 'scanning' || row.removed_at) return 'skipped';
  const mimeType = row.storage_path.endsWith('.png') ? 'image/png' : row.storage_path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  const found = await check(client, id, { bucket, kind: 'image', path: row.storage_path, mimeType, identityId: null, userId: null, thumbPath: null }, last);
  const { error: recordError } = await client.rpc(record, {
    p_id: id, p_status: found.status, p_qr: found.hasQr ?? null, p_text_flagged: found.textFlagged ?? null,
  });
  if (recordError) throw new Error('record_picture_failed');
  return found.status as Status;
}

export async function runScanCasePhotoJob(
  client: JobClient,
  photoId: string,
  attempt: { number: number; max: number },
): Promise<{ state: Status | 'skipped' }> {
  const last = attempt.number >= attempt.max;
  const { data: row, error: lookupError } = await client.from('case_attachments').select('status, storage_path').eq('id', photoId).maybeSingle();
  if (lookupError) throw new Error('case_photo_lookup_failed');
  if (!row) return { state: (await runChat(client, photoId, last)) ?? (await runPicture(client, 'club_images', CLUB_BUCKET, 'record_club_image_check', photoId, last))
    ?? (await runPicture(client, 'vendor_portfolio', WORK_BUCKET, 'record_portfolio_check', photoId, last)) ?? (await runRequestPhoto(client, photoId, last)) };
  if (row.status !== 'scanning') return { state: 'skipped' };
  try {
    const endpoint = await scannerEndpoint(client);
    if (!endpoint) {
      await recordCase(client, photoId, 'not_scanned');
      return { state: 'not_scanned' };
    }
    const { data, error } = await client.storage.from(CASE_BUCKET).download(String(row.storage_path));
    if (error || !data) throw new Error('case_photo_download_failed');
    const reply = await viaScanner(endpoint, new Uint8Array(await data.arrayBuffer()));
    const state = reply.clean ? 'clean' : 'rejected';
    await recordCase(client, photoId, state);
    return { state };
  } catch (error) {
    // The scanner was already retried; anything else is tried again by the queue.
    if (!(error instanceof ScannerError) && !last) throw error;
    await recordCase(client, photoId, 'not_scanned');
    return { state: 'not_scanned' };
  }
}
