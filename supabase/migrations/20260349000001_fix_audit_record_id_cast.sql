-- admin_write_audit accepted text but audit_log.record_id is uuid.
-- Assign / resolve / note / tags failed with:
--   column "record_id" is of type uuid but expression is of type text

create or replace function public.admin_write_audit(
  p_action text,
  p_table_name text,
  p_record_id text,
  p_payload jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;

  begin
    v_record_id := nullif(trim(p_record_id), '')::uuid;
  exception
    when invalid_text_representation then
      v_record_id := null;
  end;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    p_action,
    p_table_name,
    v_record_id,
    coalesce(p_payload, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.admin_write_audit(text, text, text, jsonb) from public;
grant execute on function public.admin_write_audit(text, text, text, jsonb) to authenticated;
