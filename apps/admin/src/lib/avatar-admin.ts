/**
 * Admin helpers for the avatar moderation queue (Prompt 109).
 * Never logs contact data or raw image bytes — IDs and codes only.
 */
import type { AskAlertSupabase } from '@askalert/db';
import { adminBrowserClient } from './supabase-browser';

export type AdminAvatarRow = {
  id: string;
  user_id: string;
  mode: 'buyer' | 'vendor';
  status: string;
  reason_code: string | null;
  scanned_at: string | null;
  created_at: string;
  display_name: string | null;
  storage_path: string | null;
  signed_preview_url?: string | null;
};

export type DecideResult =
  | { ok: true }
  | { ok: false; error: string };

export type AvatarQueueCounts = {
  needs_review: number;
  pending_scan: number;
  approved: number;
  rejected: number;
};

type StorageError = { message?: string; statusCode?: string | number; error?: string };

type RpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: StorageError | null }>;
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<{ data: { signedUrl: string } | null; error: StorageError | null }>;
      download: (
        path: string,
      ) => Promise<{ data: Blob | null; error: StorageError | null }>;
      upload: (
        path: string,
        body: Blob,
        options?: { contentType?: string; upsert?: boolean },
      ) => Promise<{ data: { path: string } | null; error: StorageError | null }>;
      getPublicUrl: (path: string) => { data: { publicUrl: string } };
    };
  };
};

function asRpc(client: AskAlertSupabase): RpcClient {
  return client as unknown as RpcClient;
}

export async function fetchAvatarQueueCounts(
  client: AskAlertSupabase,
): Promise<{ ok: true; counts: AvatarQueueCounts } | { ok: false; error: string }> {
  const { data, error } = await asRpc(client).rpc('avatar_queue_counts', {});
  if (error) return { ok: false, error: error.message ?? 'Failed to load counts.' };
  const counts = data as AvatarQueueCounts | null;
  if (!counts || typeof counts.needs_review !== 'number') {
    return { ok: false, error: 'Unexpected counts payload.' };
  }
  return {
    ok: true,
    counts: {
      needs_review: counts.needs_review ?? 0,
      pending_scan: counts.pending_scan ?? 0,
      approved: counts.approved ?? 0,
      rejected: counts.rejected ?? 0,
    },
  };
}

export async function listAvatarQueue(
  client: AskAlertSupabase,
  status: 'needs_review' | 'pending_scan' | 'approved' | 'rejected' = 'needs_review',
  limit = 50,
): Promise<{ ok: true; rows: AdminAvatarRow[] } | { ok: false; error: string }> {
  const { data, error } = await asRpc(client).rpc('list_avatar_queue', {
    p_status: status,
    p_limit: limit,
  });
  if (error) {
    return { ok: false, error: error.message ?? 'Failed to load queue.' };
  }
  const rows = ((data as AdminAvatarRow[]) ?? []).map((row) => ({ ...row }));

  // Generate preview URLs: public URL for approved, signed URL for all others.
  await Promise.all(
    rows.map(async (row) => {
      if (!row.storage_path) return;
      if (status === 'approved') {
        const path = row.storage_path.replace(/^\/+/, '');
        row.signed_preview_url = asRpc(client).storage.from('avatars').getPublicUrl(path).data.publicUrl;
        return;
      }
      const signed = await asRpc(client).storage
        .from('avatars-pending')
        .createSignedUrl(row.storage_path, 300);
      if (signed.data?.signedUrl) {
        row.signed_preview_url = signed.data.signedUrl;
      }
    }),
  );

  return { ok: true, rows };
}

function storageErrMsg(err: StorageError): string {
  const parts: string[] = [];
  if (err.statusCode) parts.push(`HTTP ${err.statusCode}`);
  if (err.error) parts.push(err.error);
  if (err.message) parts.push(err.message);
  return parts.join(' — ') || 'Unknown storage error';
}

async function publishPendingToPublic(
  client: AskAlertSupabase,
  storagePath: string,
): Promise<{ ok: true; publicUrl: string } | { ok: false; error: string }> {
  const sb = asRpc(client);
  // Strip any accidental leading slash — Storage paths must not start with /.
  const cleanPath = storagePath.replace(/^\/+/, '');

  const downloaded = await sb.storage.from('avatars-pending').download(cleanPath);
  if (downloaded.error || !downloaded.data) {
    const detail = downloaded.error ? storageErrMsg(downloaded.error) : 'empty blob';
    return { ok: false, error: `Could not load the pending photo: ${detail}` };
  }

  // Use the blob's actual MIME type rather than assuming webp.
  const contentType = downloaded.data.type || 'image/webp';

  const uploaded = await sb.storage.from('avatars').upload(cleanPath, downloaded.data, {
    contentType,
    upsert: true,
  });
  if (uploaded.error) {
    const detail = storageErrMsg(uploaded.error);
    return { ok: false, error: `Could not publish photo to gallery: ${detail}` };
  }

  const publicUrl = sb.storage.from('avatars').getPublicUrl(cleanPath).data.publicUrl;
  if (!publicUrl) {
    return { ok: false, error: 'Published photo but public URL was missing.' };
  }
  return { ok: true, publicUrl };
}

export async function decideAvatar(
  client: AskAlertSupabase,
  avatarId: string,
  decision: 'approved' | 'rejected',
  reasonCode?: string,
  storagePath?: string | null,
): Promise<DecideResult> {
  let approvedUrl: string | null = null;
  if (decision === 'approved') {
    if (!storagePath) {
      return { ok: false, error: 'Missing storage path for publish.' };
    }
    const published = await publishPendingToPublic(client, storagePath);
    // If the object already exists in the public bucket (e.g. double-click),
    // upsert:true handles it — a "Duplicate" error here means the DB already
    // recorded the approval, so treat it as success.
    if (!published.ok) {
      if (published.error.toLowerCase().includes('duplicate') || published.error.toLowerCase().includes('already')) {
        const cleanPath = storagePath.replace(/^\/+/, '');
        approvedUrl = asRpc(client).storage.from('avatars').getPublicUrl(cleanPath).data.publicUrl;
      } else {
        return published;
      }
    } else {
      approvedUrl = published.publicUrl;
    }
  }

  const { error } = await asRpc(client).rpc('decide_avatar', {
    p_avatar_id: avatarId,
    p_decision: decision,
    p_reason_code: reasonCode ?? null,
    p_approved_url: approvedUrl,
  });
  if (error) {
    return { ok: false, error: error.message ?? 'Failed to update avatar.' };
  }
  return { ok: true };
}

/** Convenience for pages that only have the admin browser client. */
export async function signAvatarPreview(storagePath: string): Promise<string | null> {
  const client = adminBrowserClient();
  if (!client || !storagePath) return null;
  const signed = await asRpc(client as unknown as AskAlertSupabase).storage
    .from('avatars-pending')
    .createSignedUrl(storagePath, 300);
  return signed.data?.signedUrl ?? null;
}
