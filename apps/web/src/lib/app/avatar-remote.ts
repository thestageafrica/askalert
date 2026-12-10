/**
 * Client-side helpers for the profile avatar upload flow (Prompt 109).
 * Never stores contact data or file names.
 */
import { webBrowserClient } from '../supabase-browser';

export type AvatarUploadRequest = {
  avatar_id: string;
  storage_path: string;
  signed_url: string;
  token: string;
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

type RpcError = { message?: string; details?: string | null; code?: string } | null;

type RpcClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError }>;
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => Promise<{ data: unknown; error: RpcError }>;
      };
    };
  };
  storage: {
    from: (bucket: string) => {
      createSignedUploadUrl: (
        path: string,
      ) => Promise<{ data: { signedUrl: string; token: string; path: string } | null; error: { message?: string } | null }>;
      uploadToSignedUrl: (
        path: string,
        token: string,
        body: Blob,
        options?: { contentType?: string; upsert?: boolean },
      ) => Promise<{ data: { path: string } | null; error: { message?: string } | null }>;
    };
  };
};

export type AvatarUploadQuota = {
  mode: 'buyer' | 'vendor';
  limit: number;
  used: number;
  remaining: number;
  window_hours: number;
  next_allowed_at: string | null;
};

export type AvatarUploadFailure = {
  ok: false;
  error: string;
  nextAllowedAt?: string | null;
};

function parseRateLimitDetail(details: string | null | undefined): string | null {
  if (!details) return null;
  try {
    const parsed = JSON.parse(details) as { next_allowed_at?: string | null };
    return typeof parsed.next_allowed_at === 'string' ? parsed.next_allowed_at : null;
  } catch {
    // DETAIL may already be an ISO timestamp.
    if (/^\d{4}-\d{2}-\d{2}/.test(details)) return details;
    return null;
  }
}

/** Remaining uploads in the rolling 24h window, plus next allowed time when blocked. */
export async function getAvatarUploadQuota(
  mode: 'buyer' | 'vendor',
): Promise<{ ok: true; quota: AvatarUploadQuota } | { ok: false; error: string }> {
  const sb = webBrowserClient() as unknown as RpcClient | null;
  if (!sb) return { ok: false, error: 'Supabase not configured.' };
  const { data, error } = await sb.rpc('avatar_upload_quota', { p_mode: mode });
  if (error) return { ok: false, error: error.message ?? 'Could not load upload quota.' };
  const quota = data as AvatarUploadQuota | null;
  if (!quota || typeof quota.remaining !== 'number') {
    return { ok: false, error: 'Could not load upload quota.' };
  }
  return { ok: true, quota };
}

/** Human countdown like "2h 15m" or "45s". */
export function formatUploadCountdown(nextAllowedAt: string, nowMs = Date.now()): string {
  const target = Date.parse(nextAllowedAt);
  if (!Number.isFinite(target)) return 'a little while';
  const ms = Math.max(0, target - nowMs);
  const totalSec = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

/** Request a signed upload URL for a new avatar. Rate-limited to 3 / 24h. */
export async function requestAvatarUpload(
  mode: 'buyer' | 'vendor',
): Promise<{ ok: true; data: AvatarUploadRequest } | AvatarUploadFailure> {
  const sb = webBrowserClient() as unknown as RpcClient | null;
  if (!sb) return { ok: false, error: 'Supabase not configured.' };

  const { data, error } = await sb.rpc('request_avatar_upload', { p_mode: mode });
  if (error) {
    if (error.message?.includes('rate_limit_exceeded')) {
      const nextAllowedAt = parseRateLimitDetail(error.details);
      const wait = nextAllowedAt ? formatUploadCountdown(nextAllowedAt) : null;
      return {
        ok: false,
        error: wait
          ? `You can upload at most 3 photos every 24 hours. Try again in ${wait}.`
          : 'You can upload at most 3 photos every 24 hours. Please try again later.',
        nextAllowedAt,
      };
    }
    return { ok: false, error: error.message ?? 'Could not start photo upload.' };
  }

  const result = data as {
    avatar_id?: string;
    storage_path?: string;
    signed_url?: string | null;
    token?: string | null;
    expires_in?: number;
  } | null;

  if (!result?.avatar_id || !result.storage_path) {
    return { ok: false, error: 'Could not start photo upload.' };
  }

  let signedUrl = typeof result.signed_url === 'string' && result.signed_url ? result.signed_url : '';
  let token = typeof result.token === 'string' && result.token ? result.token : '';

  // SQL helper often returns null or a relative path — rebuild via Storage API.
  if (!signedUrl || signedUrl.startsWith('/') || !token) {
    const signed = await sb.storage.from('avatars-pending').createSignedUploadUrl(result.storage_path);
    if (signed.error || !signed.data?.signedUrl || !signed.data.token) {
      return { ok: false, error: 'Photo upload is not available right now. Please try again shortly.' };
    }
    signedUrl = signed.data.signedUrl;
    token = signed.data.token;
  }

  return {
    ok: true,
    data: {
      avatar_id: result.avatar_id,
      storage_path: result.storage_path,
      signed_url: signedUrl,
      token,
      expires_in: result.expires_in ?? 300,
    },
  };
}

/** Upload WebP bytes using the signed upload token (preferred Supabase path). */
export async function uploadAvatarToSignedUrl(
  storagePath: string,
  token: string,
  webpBlob: Blob,
  signedUrlFallback?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sb = webBrowserClient() as unknown as RpcClient | null;
  if (sb) {
    const uploaded = await sb.storage.from('avatars-pending').uploadToSignedUrl(storagePath, token, webpBlob, {
      contentType: 'image/webp',
      upsert: true,
    });
    if (!uploaded.error) return { ok: true };
  }

  // Fallback for older clients / transient Storage helper gaps.
  if (signedUrlFallback) {
    try {
      const res = await fetch(signedUrlFallback, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/webp' },
        body: webpBlob,
      });
      if (res.ok) return { ok: true };
      return { ok: false, error: `Upload failed (${res.status}).` };
    } catch {
      return { ok: false, error: 'Network error during upload.' };
    }
  }

  return { ok: false, error: 'Photo upload is not available right now. Please try again shortly.' };
}

/** Notify the server that the upload finished, triggering the scan pipeline. */
export async function completeAvatarUpload(
  avatarId: string,
): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  const sb = webBrowserClient() as unknown as RpcClient | null;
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
  const sb = webBrowserClient() as unknown as RpcClient | null;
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
  const sb = webBrowserClient() as unknown as RpcClient | null;
  if (!sb) return null;
  const { data } = await sb.rpc('get_profile_avatar', { p_user_id: userId });
  return typeof data === 'string' ? data : null;
}

/** Approved photo for the signed-in user in a specific app mode. */
export async function getMyProfileAvatar(
  mode: 'buyer' | 'vendor',
): Promise<string | null> {
  const sb = webBrowserClient() as unknown as RpcClient | null;
  if (!sb) return null;
  const { data } = await sb.rpc('get_my_profile_avatar', { p_mode: mode });
  return typeof data === 'string' && data ? data : null;
}

/** Fetch a single app setting value (e.g. assistant_avatar_url). */
export async function getAppSetting(key: string): Promise<string | null> {
  const sb = webBrowserClient() as unknown as RpcClient | null;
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
