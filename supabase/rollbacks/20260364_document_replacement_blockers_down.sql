-- Down steps for 20260364000002_document_replacement_blockers.sql.
-- Puts back the approval blocker check from 20260359000002_vendor_documents_real.sql, where a
-- replaced rejected or expired file blocks approval again. No rows are changed.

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
    );

  return v_result;
end;
$$;

revoke all on function public.vendor_document_approval_blockers(uuid) from public, anon;
grant execute on function public.vendor_document_approval_blockers(uuid) to authenticated, service_role;
