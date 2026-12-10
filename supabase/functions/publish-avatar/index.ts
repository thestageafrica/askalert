/**
 * publish-avatar edge function.
 *
 * Called by the admin UI when an admin approves a pending profile photo.
 * Uses service_role to bypass Storage RLS (browser-side writes to the public
 * avatars bucket are blocked by RLS when is_admin() evaluation is unavailable
 * in the Storage auth context — same class of issue as vendor-identity-check).
 *
 * Request: POST, Bearer {admin_jwt}, body { avatar_id: string }
 * Response: { ok: true } | { ok: false, error: string }
 *
 * Flow:
 *   1. Verify admin JWT and admin role.
 *   2. Download photo from avatars-pending (service_role).
 *   3. Upload to avatars bucket (service_role, upsert).
 *   4. Call decide_avatar RPC with the resulting public URL.
 *
 * Security:
 *   - Admin role check runs before any Storage operation.
 *   - Never logs storage paths, file bytes, or display names.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { jsonCors, preflight } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';

const SUPABASE_URL     = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') {
    return jsonCors({ code: 'method_not_allowed' }, 405, req);
  }

  // 1. Verify caller is a signed-in admin.
  const auth = await verifyUser(req);
  if (!auth.ok) return auth.response;

  const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  // Check admin role.
  const { data: roleRow } = await sb
    .from('user_roles')
    .select('role')
    .eq('user_id', auth.userId)
    .in('role', ['admin_super', 'admin_operations', 'admin_support'])
    .maybeSingle();

  if (!roleRow) {
    return jsonCors({ code: 'forbidden', message: 'Admin role required.' }, 403, req);
  }

  // 2. Parse body.
  let avatarId: string | undefined;
  try {
    const body = (await req.json()) as { avatar_id?: string };
    avatarId = body.avatar_id?.trim();
  } catch {
    return jsonCors({ code: 'bad_request', message: 'Invalid JSON body.' }, 400, req);
  }
  if (!avatarId) {
    return jsonCors({ code: 'bad_request', message: 'avatar_id is required.' }, 400, req);
  }

  // 3. Fetch the avatar row to get storage_path.
  const { data: avatar, error: fetchErr } = await sb
    .from('profile_avatars')
    .select('id, storage_path, status')
    .eq('id', avatarId)
    .maybeSingle();

  if (fetchErr || !avatar) {
    return jsonCors({ code: 'not_found', message: 'Avatar not found.' }, 404, req);
  }

  const storagePath = (avatar.storage_path as string | null)?.replace(/^\/+/, '') ?? '';
  if (!storagePath) {
    return jsonCors({ code: 'bad_request', message: 'Avatar has no storage path.' }, 400, req);
  }

  // 4. Download from avatars-pending (service_role bypasses all Storage RLS).
  const { data: fileData, error: dlErr } = await sb.storage
    .from('avatars-pending')
    .download(storagePath);

  if (dlErr || !fileData) {
    return jsonCors(
      { code: 'download_failed', message: `Could not read pending photo: ${dlErr?.message ?? 'empty'}` },
      500, req,
    );
  }

  // 5. Upload to public avatars bucket (upsert — idempotent on retry).
  const contentType = fileData.type || 'image/webp';
  const { error: uploadErr } = await sb.storage
    .from('avatars')
    .upload(storagePath, fileData, { contentType, upsert: true });

  if (uploadErr) {
    return jsonCors(
      { code: 'upload_failed', message: uploadErr.message },
      500, req,
    );
  }

  const publicUrl = sb.storage.from('avatars').getPublicUrl(storagePath).data.publicUrl;

  // 6. Record the decision in the DB via decide_avatar RPC.
  const { error: rpcErr } = await sb.rpc('decide_avatar', {
    p_avatar_id:    avatarId,
    p_decision:     'approved',
    p_reason_code:  null,
    p_approved_url: publicUrl,
  });

  if (rpcErr) {
    return jsonCors(
      { code: 'rpc_failed', message: rpcErr.message },
      500, req,
    );
  }

  return jsonCors({ ok: true, public_url: publicUrl }, 200, req);
});
