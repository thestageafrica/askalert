-- Prompt 75 gate. A file that a vendor replaced does not block approval any more.
--
-- Before this, a rejected or expired file blocked approval for good. Nothing could remove it,
-- so a vendor who uploaded a fresh passport photo was still blocked. Now a file is ignored when
-- a newer usable file of the same kind, for the same service and requirement, exists.
-- "Usable" uses the same rule as vendor_usable_documents(), so a newer file that is itself
-- rejected or expired does not replace anything.
-- Mirrors documentApprovalBlockers() in packages/db/src/vendor-documents.ts.

create or replace function public.vendor_document_approval_blockers(p_vendor_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_configured boolean := public.vendor_scanner_configured();
  v_result jsonb;
begin
  if not (public.is_admin() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'document_id', d.id,
    'kind', d.kind::text,
    'reason', case
      when d.status = 'rejected' then 'rejected'
      when d.status = 'expired'
        or (d.expires_at is not null and d.expires_at < timezone('utc', now())) then 'expired'
      else 'scanning'
    end
  ) order by d.created_at), '[]'::jsonb)
  into v_result
  from public.vendor_documents d
  where d.vendor_profile_id = p_vendor_profile_id
    and d.status <> 'pending_upload'
    and (
      d.status in ('rejected', 'scanning', 'expired')
      or (d.status = 'uploaded' and v_configured)
      or (d.expires_at is not null and d.expires_at < timezone('utc', now()))
    )
    and not exists (
      select 1
      from public.vendor_usable_documents(p_vendor_profile_id) n
      where n.kind = d.kind
        and n.service_ref is not distinct from d.service_ref
        and n.requirement_key is not distinct from d.requirement_key
        and n.created_at > d.created_at
    );

  return v_result;
end;
$$;

revoke all on function public.vendor_document_approval_blockers(uuid) from public, anon;
grant execute on function public.vendor_document_approval_blockers(uuid) to authenticated, service_role;
