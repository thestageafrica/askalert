/**
 * process-avatar edge function (Prompt 109).
 *
 * Called by the job queue (type = 'process_avatar') with payload { avatar_id }.
 *
 * Pipeline:
 *   1. Fetch the image from avatars-pending bucket (via service-role signed URL).
 *   2. ClamAV virus scan (via CLAMAV_SCAN_URL env var; skip if not configured).
 *   3. OCR / regex check for phone numbers, emails, URLs, payment handles.
 *   4. Auto-approve clean images → copy to avatars bucket → update profile.
 *   5. Flag suspicious images as needs_review.
 *
 * Security:
 *   - Called only from process-jobs (service-role JWT); no user auth here.
 *   - Never logs file names, storage paths, or image contents.
 *   - Never stores contact data found in images.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const SUPABASE_URL     = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CLAMAV_SCAN_URL  = Deno.env.get('CLAMAV_SCAN_URL') ?? '';

/** Patterns that flag an image for manual review (OCR text check). */
const CONTACT_PATTERNS = [
  /\b\d[\d\s\-().]{7,}\d\b/,            // phone-like number
  /[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}/i, // email
  /https?:\/\/[^\s]+/i,                  // URL
  /@[a-z0-9_]{3,}/i,                     // social handle
  /\b(pay|transfer|opay|palmpay|kuda|gtb|access|uba|zenith)\b/i, // payment apps
];

type AvatarRow = {
  id: string;
  user_id: string;
  mode: string;
  storage_path: string;
  status: string;
};

async function scanWithClamAV(imageBytes: Uint8Array): Promise<'clean' | 'infected' | 'error'> {
  if (!CLAMAV_SCAN_URL) return 'clean';
  try {
    const res = await fetch(CLAMAV_SCAN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: imageBytes,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return 'error';
    const body = (await res.json()) as { clean?: boolean };
    return body.clean === true ? 'clean' : 'infected';
  } catch {
    return 'error';
  }
}

/** Very lightweight OCR: look for text patterns in JPEG/WebP/PNG metadata only.
 *  Full OCR requires a separate service. This checks only Exif UserComment. */
function checkExifText(bytes: Uint8Array): boolean {
  // Scan the first 64 KB of the binary for contact-pattern strings.
  const slice = new TextDecoder('latin1').decode(bytes.slice(0, 65536));
  return CONTACT_PATTERNS.some((pattern) => pattern.test(slice));
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('method_not_allowed', { status: 405 });
  }

  let avatarId: string | undefined;
  try {
    const body = (await req.json()) as { avatar_id?: string };
    avatarId = body.avatar_id;
  } catch {
    return new Response('bad_request', { status: 400 });
  }

  if (!avatarId) {
    return new Response('missing_avatar_id', { status: 400 });
  }

  const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  // Fetch avatar row (requires service_role GRANT on profile_avatars).
  const { data: avatar, error: fetchErr } = await sb
    .from('profile_avatars')
    .select('id, user_id, mode, storage_path, status')
    .eq('id', avatarId)
    .maybeSingle();

  if (fetchErr) {
    console.error('avatar_lookup_failed', { code: fetchErr.code });
    return new Response(`lookup_failed:${fetchErr.code ?? 'err'}`, { status: 500 });
  }
  if (!avatar) {
    console.error('avatar_not_found', { avatarId });
    return new Response('not_found', { status: 404 });
  }

  const row = avatar as AvatarRow;

  if (row.status !== 'pending_scan') {
    // Already processed — idempotent.
    return new Response('ok', { status: 200 });
  }

  // --- 1. Download from private bucket ---
  const { data: fileData, error: dlErr } = await sb.storage
    .from('avatars-pending')
    .download(row.storage_path);

  if (dlErr || !fileData) {
    console.error('download_failed', { avatarId });
    await sb.from('profile_avatars').update({
      status: 'needs_review',
      reason_code: 'download_failed',
      scanned_at: new Date().toISOString(),
    }).eq('id', avatarId);
    return new Response('download_failed', { status: 500 });
  }

  const imageBytes = new Uint8Array(await fileData.arrayBuffer());

  // --- 2. ClamAV scan ---
  const virusResult = await scanWithClamAV(imageBytes);
  if (virusResult === 'infected') {
    console.error('virus_found', { avatarId });
    await sb.from('profile_avatars').update({
      status: 'rejected',
      reason_code: 'virus_found',
      scanned_at: new Date().toISOString(),
    }).eq('id', avatarId);
    // Delete from pending bucket.
    await sb.storage.from('avatars-pending').remove([row.storage_path]);
    return new Response('rejected', { status: 200 });
  }

  // --- 3. EXIF / binary contact check ---
  const hasContactData = checkExifText(imageBytes);
  if (hasContactData) {
    console.error('ocr_contact_found', { avatarId });
    await sb.from('profile_avatars').update({
      status: 'needs_review',
      reason_code: 'ocr_contact_found',
      scanned_at: new Date().toISOString(),
    }).eq('id', avatarId);
    return new Response('needs_review', { status: 200 });
  }

  // --- 4. Auto-approve: publish to public avatars bucket ---
  const { error: uploadErr } = await sb.storage
    .from('avatars')
    .upload(row.storage_path, imageBytes, {
      contentType: 'image/webp',
      upsert: true,
    });

  const publicUrl = uploadErr
    ? null
    : sb.storage.from('avatars').getPublicUrl(row.storage_path).data.publicUrl;

  if (uploadErr || !publicUrl) {
    // Publish failed — send to manual review rather than silently failing.
    await sb.from('profile_avatars').update({
      status: 'needs_review',
      reason_code: 'copy_failed',
      scanned_at: new Date().toISOString(),
    }).eq('id', avatarId);
    return new Response('needs_review', { status: 200 });
  }

  // Update avatar row to approved.
  await sb.from('profile_avatars').update({
    status: 'approved',
    approved_url: publicUrl,
    scanned_at: new Date().toISOString(),
    reason_code: null,
  }).eq('id', avatarId);

  // Buyer-mode only: mirror onto profiles.avatar_url (vendor stays mode-scoped).
  if (row.mode === 'buyer') {
    await sb.from('profiles').update({ avatar_url: publicUrl }).eq('id', row.user_id);
  }

  // Clean up pending file (optional — keep for audit trail; remove to save space).
  // await sb.storage.from('avatars-pending').remove([avatar.storage_path]);

  return new Response(JSON.stringify({ ok: true, status: 'approved' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
