/**
 * Client-side helpers for the profile avatar upload flow (Prompt 109).
 * Never stores contact data or file names.
 */
import { webBrowserClient } from '../supabase-browser';

export type AvatarUploadRequest = {
  avatar_id: string;
  storage_path: string;
  signed_url: string;
  expires_in: number;
};

export type AvatarStatus = 'pending_upload' | 'pending_scan' | 'approved' | 'rejected' | 'needs_review';

export type AvatarRow = {
  id: string;
  status: AvatarStatus;
  approved_url: string | null;
  reason_code: string | null;
  created_at: string;
};

export type AvatarQueueRow = {
  id: string;
  user_id: string;
  mode: string;
  status: string;
  reason_code: string | null;
  scanned_at: string | null;
  created_at: string;
  display_name: string | null;
};

type UnknownRpc = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => Promise<{ data: unknown; error: { message?: string } | null }>;
      };
    };
  };
};

/** Request a signed upload URL for a new avatar. Rate-limited to 3/day. */
export async function requestAvatarUpload(
  mode: 'buyer' | 'vendor',
): Promise<{ ok: true; data: AvatarUploadRequest } | { ok: false; error: string }> {
  const sb = webBrowserClient() as unknown as UnknownRpc | null;
  if (!sb) return { ok: false, error: 'Supabase not configured.' };
  const { data, error } = await sb.rpc('request_avatar_upload', { p_mode: mode });
  if (error) {
    if (error.message?.includes('rate_limit_exceeded')) {
      return { ok: false, error: 'You can upload at most 3 photos per day. Try again tomorrow.' };
    }
    return { ok: false, error: error.message ?? 'Could not start photo upload.' };
  }
  const result = data as AvatarUploadRequest;
  if (!result?.signed_url) {
    return { ok: false, error: 'Photo upload is not available right now. Please try again shortly.' };
  }
  return { ok: true, data: result };
}

/** Upload the WebP bytes to the signed URL returned by requestAvatarUpload. */
export async function uploadAvatarToSignedUrl(
  signedUrl: string,
  webpBlob: Blob,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/webp' },
      body: webpBlob,
    });
    if (!res.ok) {
      return { ok: false, error: `Upload failed (${res.status}).` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'Network error during upload.' };
  }
}

/** Notify the server that the upload finished, triggering the scan pipeline. */
export async function completeAvatarUpload(
  avatarId: string,
): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  const sb = webBrowserClient() as unknown as UnknownRpc | null;
  if (!sb) return { ok: false, error: 'Supabase not configured.' };
  const { data, error } = await sb.rpc('complete_avatar_upload', { p_avatar_id: avatarId });
  if (error) {
    return { ok: false, error: error.message ?? 'Could not confirm upload.' };
  }
  return { ok: true, status: (data as string) ?? 'pending_scan' };
}

/** Poll the avatar row for status changes (call after completeAvatarUpload). */
export async function getAvatarStatus(
  avatarId: string,
): Promise<{ ok: true; row: AvatarRow } | { ok: false; error: string }> {
  const sb = webBrowserClient() as unknown as UnknownRpc | null;
  if (!sb) return { ok: false, error: 'Supabase not configured.' };
  const { data, error } = await sb
    .from('profile_avatars')
    .select('id, status, approved_url, reason_code, created_at')
    .eq('id', avatarId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message ?? 'Query failed.' };
  if (!data) return { ok: false, error: 'Row not found.' };
  return { ok: true, row: data as AvatarRow };
}

/** Fetch the avatar URL for a user, respecting visibility rules. */
export async function getProfileAvatar(
  userId: string,
): Promise<string | null> {
  const sb = webBrowserClient() as unknown as UnknownRpc | null;
  if (!sb) return null;
  const { data } = await sb.rpc('get_profile_avatar', { p_user_id: userId });
  return typeof data === 'string' ? data : null;
}

/** Fetch a single app setting value (e.g. assistant_avatar_url). */
export async function getAppSetting(key: string): Promise<string | null> {
  const sb = webBrowserClient() as unknown as UnknownRpc | null;
  if (!sb) return null;
  const { data } = await sb.rpc('get_app_setting', { p_key: key });
  return typeof data === 'string' && data ? data : null;
}

/** Human-readable rejection reason shown to the user. */
export function avatarRejectionReason(reasonCode: string | null): string {
  switch (reasonCode) {
    case 'virus_found':
      return 'Your photo was rejected because a security issue was detected. Please try a different image.';
    case 'ocr_contact_found':
      return 'Your photo appears to contain a phone number, email, or link. Please upload a plain headshot without any text.';
    case 'manual_reject':
      return 'Your photo was not approved. Please use a clear headshot of your face with no text or logos.';
    case 'copy_failed':
    case 'download_failed':
      return 'Something went wrong processing your photo. Please try again.';
    default:
      return 'Your photo was not approved. Please try a different image.';
  }
}
