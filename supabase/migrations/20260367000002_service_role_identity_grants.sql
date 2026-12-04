-- Grant explicit table privileges to service_role for Edge Functions (vendor-identity-check, etc.).
-- Production Supabase runs PostgREST queries from Edge Functions under the service_role database
-- role, which requires explicit table GRANTs in addition to RLS bypass.

grant select, insert, update, delete on public.vendor_profiles to service_role;
grant select on public.app_settings to service_role;
grant select, insert, update, delete on public.identity_checks to service_role;
grant insert on public.audit_log to service_role;

do $$
begin
  if to_regclass('public.admin_notifications') is not null then
    execute 'grant select, insert, update on public.admin_notifications to service_role';
  end if;
end
$$;
