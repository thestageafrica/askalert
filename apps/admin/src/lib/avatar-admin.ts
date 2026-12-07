/**
 * Admin helpers for the avatar moderation queue (Prompt 109).
 * Never logs user names, file names, or image content — IDs and codes only.
 */
import type { AskAlertSupabase } from '@askalert/db';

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

export async function listAvatarQueue(
  client: AskAlertSupabase,
  status: 'needs_review' | 'pending_scan' | 'approved' | 'rejected' = 'needs_review',
  limit = 50,
): Promise<{ ok: true; rows: AdminAvatarRow[] } | { ok: false; error: string }> {
  const { data, error } = await (client as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>
  }).rpc('list_avatar_queue', { p_status: status, p_limit: limit });
  if (error) {
    return { ok: false, error: error.message ?? 'Failed to load queue.' };
  }
  return { ok: true, rows: (data as AdminAvatarRow[]) ?? [] };
}

export async function decideAvatar(
  client: AskAlertSupabase,
  avatarId: string,
  decision: 'approved' | 'rejected',
  reasonCode?: string,
): Promise<DecideResult> {
  const { error } = await (client as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>
  }).rpc('decide_avatar', {
    p_avatar_id: avatarId,
    p_decision: decision,
    p_reason_code: reasonCode ?? null,
  });
  if (error) {
    return { ok: false, error: error.message ?? 'Failed to update avatar.' };
  }
  return { ok: true };
}

/** Fetch a signed URL for previewing a pending avatar (service-role required server-side;
 *  for now we just return storage_path as a hint since admin runs client-side). */
export function avatarPreviewHint(row: AdminAvatarRow): string {
  return row.storage_path
    ? `avatars-pending/${row.storage_path}`
    : '(no path)';
}
