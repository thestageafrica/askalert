/**
 * Process a pending profile avatar using the process-jobs service-role client.
 * Mirrors supabase/functions/process-avatar but avoids a second HTTP hop.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CLAMAV_SCAN_URL = Deno.env.get('CLAMAV_SCAN_URL') ?? '';

const CONTACT_PATTERNS = [
  /\b\d[\d\s\-().]{7,}\d\b/,
  /[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}/i,
  /https?:\/\/[^\s]+/i,
  /@[a-z0-9_]{3,}/i,
  /\b(pay|transfer|opay|palmpay|kuda|gtb|access|uba|zenith)\b/i,
];

type AvatarRow = {
  id: string;
  user_id: string;
  mode: string;
  storage_path: string;
  status: string;
};

export type ProcessAvatarOutcome = {
  state: 'approved' | 'rejected' | 'needs_review' | 'ok' | 'retry';
  reason?: string;
};

async function scanWithClamAV(imageBytes: Uint8Array): Promise<'clean' | 'infected' | 'error'> {
  if (!CLAMAV_SCAN_URL) return 'clean';
  try {
    const res = await fetch(CLAMAV_SCAN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: imageBytes as BodyInit,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return 'error';
    const body = (await res.json()) as { clean?: boolean };
    return body.clean === true ? 'clean' : 'infected';
  } catch {
    return 'error';
  }
}

function checkExifText(bytes: Uint8Array): boolean {
  const slice = new TextDecoder('latin1').decode(bytes.slice(0, 65536));
  return CONTACT_PATTERNS.some((pattern) => pattern.test(slice));
}

export async function runProcessAvatarJob(
  client: SupabaseClient,
  avatarId: string,
): Promise<ProcessAvatarOutcome> {
  if (!avatarId) return { state: 'retry', reason: 'process_avatar_missing_id' };

  const { data: avatar, error: fetchErr } = await client
    .from('profile_avatars')
    .select('id, user_id, mode, storage_path, status')
    .eq('id', avatarId)
    .maybeSingle();

  if (fetchErr) {
    return { state: 'retry', reason: `avatar_lookup_failed:${fetchErr.code ?? 'err'}` };
  }
  if (!avatar) {
    return { state: 'needs_review', reason: 'avatar_not_found' };
  }

  const row = avatar as AvatarRow;
  if (row.status !== 'pending_scan') {
    return { state: 'ok' };
  }

  const { data: fileData, error: dlErr } = await client.storage
    .from('avatars-pending')
    .download(row.storage_path);

  if (dlErr || !fileData) {
    await client.from('profile_avatars').update({
      status: 'needs_review',
      reason_code: 'download_failed',
      scanned_at: new Date().toISOString(),
    }).eq('id', avatarId);
    return { state: 'needs_review', reason: 'download_failed' };
  }

  const imageBytes = new Uint8Array(await fileData.arrayBuffer());

  const virusResult = await scanWithClamAV(imageBytes);
  if (virusResult === 'infected') {
    await client.from('profile_avatars').update({
      status: 'rejected',
      reason_code: 'virus_found',
      scanned_at: new Date().toISOString(),
    }).eq('id', avatarId);
    await client.storage.from('avatars-pending').remove([row.storage_path]);
    return { state: 'rejected', reason: 'virus_found' };
  }

  if (checkExifText(imageBytes)) {
    await client.from('profile_avatars').update({
      status: 'needs_review',
      reason_code: 'ocr_contact_found',
      scanned_at: new Date().toISOString(),
    }).eq('id', avatarId);
    return { state: 'needs_review', reason: 'ocr_contact_found' };
  }

  const { error: uploadErr } = await client.storage
    .from('avatars')
    .upload(row.storage_path, imageBytes, {
      contentType: 'image/webp',
      upsert: true,
    });

  const publicUrl = uploadErr
    ? null
    : client.storage.from('avatars').getPublicUrl(row.storage_path).data.publicUrl;

  if (uploadErr || !publicUrl) {
    await client.from('profile_avatars').update({
      status: 'needs_review',
      reason_code: 'copy_failed',
      scanned_at: new Date().toISOString(),
    }).eq('id', avatarId);
    return { state: 'needs_review', reason: 'copy_failed' };
  }

  await client.from('profile_avatars').update({
    status: 'approved',
    approved_url: publicUrl,
    scanned_at: new Date().toISOString(),
    reason_code: null,
  }).eq('id', avatarId);

  // Buyer-mode only: mirror onto profiles.avatar_url (vendor stays mode-scoped).
  if (row.mode === 'buyer') {
    await client.from('profiles').update({ avatar_url: publicUrl }).eq('id', row.user_id);
  }

  return { state: 'approved' };
}
