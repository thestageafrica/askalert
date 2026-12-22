-- Rollback for migration 160: the flags function returns the raw switch again (migration 155 body); the admin read is dropped.
drop function if exists public.admin_vendor_template_switches();

create or replace function public.wa_vendor_template_flags()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(substr(s.key, 20), (s.value #>> '{}')::boolean)
      from public.app_settings s
     where left(s.key, 19) = 'wa_vendor_template_' and jsonb_typeof(s.value) = 'boolean'
  ), '{}'::jsonb);
end;
$$;
revoke all on function public.wa_vendor_template_flags() from public, anon, authenticated;
grant execute on function public.wa_vendor_template_flags() to service_role;
