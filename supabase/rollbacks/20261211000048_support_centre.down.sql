-- Rollback for 20261211000048_support_centre.sql
-- Replies and photo records are dropped with their tables. Files already in the case-evidence
-- bucket are left in place; remove them in Storage before deleting the bucket.
drop trigger if exists claims_unfreeze_payouts on public.claims;
drop function if exists public.claims_unfreeze_payouts();

drop function if exists public.admin_resolve_claim(uuid, text, text, integer);
alter function public.admin_resolve_claim_pre48(uuid, text, text, integer) rename to admin_resolve_claim;
grant execute on function public.admin_resolve_claim(uuid, text, text, integer) to authenticated;

drop function if exists public.vendor_list_earnings();
drop function if exists public.record_case_photo_scan(uuid, text);
drop function if exists public.support_submit_photo(uuid);
drop function if exists public.support_start_photo(text, uuid, text);
drop function if exists public.admin_set_ticket_status(uuid, text);
drop function if exists public.admin_list_support_cases(text);
drop function if exists public.list_my_support_cases(text);
drop function if exists public.case_json(text, uuid, text);
drop function if exists public.support_case_reply(text, uuid, text);
drop function if exists public.case_party(text, uuid);
drop function if exists public.submit_support_case(text, text, uuid, text, text, text);
drop function if exists public.support_options(text);
drop function if exists public.case_notify_staff(uuid, text, text);
drop function if exists public.case_notify(uuid, text, uuid, text);
delete from public.notification_templates where event_key = 'support_case_reply';

create or replace function public.buyer_list_claims()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', c.id, 'request_id', c.request_id, 'booking_id', c.booking_id, 'kind', c.kind,
        'status', c.status, 'summary', c.summary, 'resolution_note', c.resolution_note,
        'created_at', c.created_at) order by c.created_at desc)
    from public.claims c
   where c.buyer_user_id = v_uid), '[]'::jsonb);
end;
$$;

drop policy if exists claims_participant_select on public.claims;
create policy claims_participant_select on public.claims
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = claims.vendor_profile_id
        and vp.user_id = auth.uid()
    )
  );

drop policy if exists case_evidence_insert on storage.objects;
drop policy if exists case_evidence_select on storage.objects;
drop function if exists public.can_view_case_file(text);
drop function if exists public.can_upload_case_file(text);
drop table if exists public.case_attachments;
drop table if exists public.case_messages;
drop trigger if exists zz_mask_contact_subject on public.claims;
alter table public.claims drop column if exists subject;
alter table public.support_tickets drop column if exists request_id, drop column if exists mode;
