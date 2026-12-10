-- Rollback: 20261210000005_mode_aware_topup_and_avatar

drop function if exists public.create_payment_invoice(text, jsonb, text);

-- Restore 2-arg create_payment_invoice from 20261209000003 if needed.
-- For a full restore, redeploy that migration's create_payment_invoice body.

drop policy if exists "avatar_pending_upload" on storage.objects;
create policy "avatar_pending_upload"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'avatars-pending');

-- notify() body is restored by redeploying 20260406000010 / 20261210000006.
