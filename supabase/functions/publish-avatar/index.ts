/**
 * publish-avatar edge function.
 *
 * Called by the admin UI when an admin approves a pending profile photo.
 * Uses service_role to bypass Storage RLS (browser-side writes to the public
 * avatars bucket are blocked by RLS — same class of issue as the
 * profile_avatars service_role fix in migration 20261210000009).
 *
 * Request: POST, Bearer {admin_jwt}, body { avatar_id: string }
 * Response: { ok: true, public_url: string } | { ok: false, code: string, message: string }
 *
 * Flow:
 *   1. Verify admin JWT (via verifyUser) + admin role (via user_roles, service_role).
 *   2. Download photo from avatars-pending (service_role — bypasses Storage RLS).
 *   3. Upload to avatars bucket (service_role, upsert — idempotent).
 *   4. Update profile_avatars + profiles tables directly (service_role).
 *      NOTE: decide_avatar RPC checks auth.uid() which is NULL for service_role
 *      clients; direct table writes match the approach already used by process-avatar.
 *   5. Write audit_log row.
 *
 * Security:
 *   - Admin role check runs before any Storage operation.
 *   - service_role bypass is guarded by the admin JWT + user_roles check.
 *   - Never logs storage paths, file bytes, or display names.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { jsonCors, preflight } from '../_shared/cors.ts';
import { staffPassed, verifyUser } from '../_shared/auth.ts';

const SUPABASE_URL     = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') {
    return jsonCors({ ok: false, code: 'method_not_allowed' }, 405, req);
  }

  try {
    // 1. Verify caller is a signed-in admin.
    const auth = await verifyUser(req);
    if (!auth.ok) return auth.response;
    if (!(await staffPassed(auth))) return jsonCors({ code: 'second_step_required' }, 403, req);

    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
      return jsonCors({ ok: false, code: 'server_misconfigured', message: 'Missing env vars.' }, 500, req);
    }

    const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });

    // Admin role check using service_role client (bypasses user_roles RLS).
    const { data: roleRow } = await sb
      .from('user_roles')
      .select('role')
      .eq('user_id', auth.userId)
      .in('role', ['admin_super', 'admin_operations', 'admin_support'])
      .maybeSingle();

    if (!roleRow) {
      return jsonCors({ ok: false, code: 'forbidden', message: 'Admin role required.' }, 403, req);
    }

    // 2. Parse body.
    let avatarId: string | undefined;
    try {
      const body = (await req.json()) as { avatar_id?: string };
      avatarId = body.avatar_id?.trim();
    } catch {
      return jsonCors({ ok: false, code: 'bad_request', message: 'Invalid JSON body.' }, 400, req);
    }
    if (!avatarId) {
      return jsonCors({ ok: false, code: 'bad_request', message: 'avatar_id is required.' }, 400, req);
    }

    // 3. Fetch avatar row.
    const { data: avatar, error: fetchErr } = await sb
      .from('profile_avatars')
      .select('id, user_id, mode, storage_path, status')
      .eq('id', avatarId)
      .maybeSingle();

    if (fetchErr) {
      return jsonCors(
        { ok: false, code: 'db_error', message: fetchErr.message },
        500, req,
      );
    }
    if (!avatar) {
      return jsonCors({ ok: false, code: 'not_found', message: 'Avatar not found.' }, 404, req);
    }

    const storagePath = ((avatar as { storage_path: string | null }).storage_path ?? '')
      .replace(/^\/+/, '');
    if (!storagePath) {
      return jsonCors({ ok: false, code: 'bad_request', message: 'Avatar has no storage path.' }, 400, req);
    }

    // Idempotent: if already approved, return success without re-publishing.
    if ((avatar as { status: string }).status === 'approved') {
      const publicUrl = sb.storage.from('avatars').getPublicUrl(storagePath).data.publicUrl;
      return jsonCors({ ok: true, public_url: publicUrl }, 200, req);
    }

    // 4. Download from avatars-pending (service_role bypasses Storage RLS).
    const { data: fileData, error: dlErr } = await sb.storage
      .from('avatars-pending')
      .download(storagePath);

    if (dlErr || !fileData) {
      return jsonCors(
        { ok: false, code: 'download_failed', message: dlErr?.message ?? 'Empty file.' },
        500, req,
      );
    }

    // 5. Upload to public avatars bucket (upsert — safe on retry).
    const contentType = fileData.type || 'image/webp';
    const { error: uploadErr } = await sb.storage
      .from('avatars')
      .upload(storagePath, fileData, { contentType, upsert: true });

    if (uploadErr) {
      return jsonCors(
        { ok: false, code: 'upload_failed', message: uploadErr.message },
        500, req,
      );
    }

    const publicUrl = sb.storage.from('avatars').getPublicUrl(storagePath).data.publicUrl;

    // 6. Update profile_avatars directly (service_role).
    //    decide_avatar RPC cannot be used here — it checks auth.uid() which is
    //    NULL for service_role clients (same as process-avatar's approach).
    const now = new Date().toISOString();
    const { error: updateErr } = await sb
      .from('profile_avatars')
      .update({
        status: 'approved',
        reason_code: null,
        reviewed_by: auth.userId,
        reviewed_at: now,
        approved_url: publicUrl,
        updated_at: now,
      })
      .eq('id', avatarId);

    if (updateErr) {
      return jsonCors(
        { ok: false, code: 'update_failed', message: updateErr.message },
        500, req,
      );
    }

    // 7. Buyer-mode only: mirror onto profiles.avatar_url (vendor stays mode-scoped).
    if ((avatar as { mode: string }).mode === 'buyer') {
      await sb
        .from('profiles')
        .update({ avatar_url: publicUrl })
        .eq('id', (avatar as { user_id: string }).user_id);
    }

    // 8. Audit log (best-effort — do not fail the request if this errors).
    try {
      await sb.from('audit_log').insert({
        actor: auth.userId,
        action: 'avatar_approved',
        table_name: 'profile_avatars',
        record_id: avatarId,
        payload: {},
      });
    } catch {
      // non-fatal
    }

    // 9. Best-effort user notification via notify RPC.
    try {
      const mode = (avatar as { mode: string }).mode;
      await sb.rpc('notify', {
        p_user_id:    (avatar as { user_id: string }).user_id,
        p_mode:       mode,
        p_event_key:  'avatar.approved',
        p_params:     {},
        p_deep_link:  mode === 'vendor' ? '/vendor/account/' : '/app/account/',
        p_dedupe_key: `avatar.approved:${avatarId}`,
      });
    } catch {
      // non-fatal
    }

    return jsonCors({ ok: true, public_url: publicUrl }, 200, req);

  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonCors({ ok: false, code: 'internal_error', message }, 500, req);
  }
});
