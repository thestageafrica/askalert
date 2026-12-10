-- Rollback: 20261210000010_avatar_admin_review_and_quota

drop trigger if exists trg_avatar_needs_review_notify on public.profile_avatars;
drop function if exists public.trg_avatar_needs_review_notify();
drop function if exists public.avatar_upload_quota(text);
drop policy if exists "avatar_pending_admin_read" on storage.objects;
drop policy if exists "avatar_public_admin_write" on storage.objects;
drop policy if exists "avatar_public_admin_update" on storage.objects;

-- Restore 3-arg decide_avatar from 20260402000001 if needed.
