-- Functions a browser keeps: each now checks who is asking. A profile phone counts only once it is verified.
-- Rollback: supabase/rollbacks/20261211000193_lockdown_caller_checks.down.sql

alter function public.get_profile_avatar(uuid, uuid) rename to get_profile_avatar_pre193;
revoke all on function public.get_profile_avatar_pre193(uuid, uuid) from public, anon, authenticated;
create function public.get_profile_avatar(p_user_id uuid, p_viewer_id uuid default null)
returns text language plpgsql stable security definer set search_path = public as $fn$
begin
  -- A browser is who its session says: a viewer id in the call is ignored.
  return public.get_profile_avatar_pre193(p_user_id, case when coalesce(auth.role(), '') in ('anon', 'authenticated') then null else p_viewer_id end);
end
$fn$;
revoke all on function public.get_profile_avatar(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_profile_avatar(uuid, uuid) to authenticated, service_role;

alter function public.get_app_setting(text) rename to get_app_setting_pre193;
revoke all on function public.get_app_setting_pre193(text) from public, anon, authenticated;
create function public.get_app_setting(p_key text)
returns text language plpgsql stable security definer set search_path = public as $fn$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') and p_key <> 'assistant_avatar_url' and not public.is_admin() then
    return null;
  end if;
  return public.get_app_setting_pre193(p_key);
end
$fn$;
revoke all on function public.get_app_setting(text) from public, anon, authenticated;
grant execute on function public.get_app_setting(text) to authenticated, service_role;

alter function public.admin_get_vendor_state(uuid) rename to admin_get_vendor_state_pre193;
revoke all on function public.admin_get_vendor_state_pre193(uuid) from public, anon, authenticated;
create function public.admin_get_vendor_state(p_user_id uuid)
returns text language plpgsql stable security definer set search_path = public as $fn$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') and p_user_id is distinct from auth.uid() and not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.admin_get_vendor_state_pre193(p_user_id);
end
$fn$;
revoke all on function public.admin_get_vendor_state(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_vendor_state(uuid) to authenticated, service_role;

alter function public.admin_request_lifecycle(uuid) rename to admin_request_lifecycle_pre193;
revoke all on function public.admin_request_lifecycle_pre193(uuid) from public, anon, authenticated;
create function public.admin_request_lifecycle(p_request_id uuid)
returns text language plpgsql stable security definer set search_path = public as $fn$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') and not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.admin_request_lifecycle_pre193(p_request_id);
end
$fn$;
revoke all on function public.admin_request_lifecycle(uuid) from public, anon, authenticated;
grant execute on function public.admin_request_lifecycle(uuid) to authenticated, service_role;

alter function public.get_whatsapp_first_contact_settings() rename to get_whatsapp_first_contact_settings_pre193;
revoke all on function public.get_whatsapp_first_contact_settings_pre193() from public, anon, authenticated;
create function public.get_whatsapp_first_contact_settings()
returns jsonb language plpgsql security definer set search_path = public as $fn$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') and not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.get_whatsapp_first_contact_settings_pre193();
end
$fn$;
revoke all on function public.get_whatsapp_first_contact_settings() from public, anon, authenticated;
grant execute on function public.get_whatsapp_first_contact_settings() to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.buyer_owns_request(p_request_id uuid, p_user_id uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select (p_user_id is not distinct from auth.uid() or coalesce(auth.role(), '') not in ('anon', 'authenticated') or public.is_admin()) and (
    p_user_id is not null
    and exists (
      select 1
      from public.requests r
      where r.id = p_request_id
        and (
          r.buyer_user_id = p_user_id
          or (
            r.whatsapp_identity_id is not null
            and exists (
              select 1
              from public.whatsapp_identities wi
              where wi.id = r.whatsapp_identity_id
                and (
                  wi.user_id = p_user_id
                  or exists (
                    select 1
                    from public.profiles pr
                    where pr.id = p_user_id
                      and pr.phone_e164 is not null
                      and pr.phone_e164 = wi.phone_e164
                      and exists (select 1 from public.verified_phones verified
                                   where verified.user_id = pr.id and verified.phone_e164 = wi.phone_e164 and verified.released_at is null)
                  )
                )
            )
          )
        )
    )
  )
$function$;

CREATE OR REPLACE FUNCTION public.conversation_user_is_participant(p_conversation_id uuid, p_user_id uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select (p_user_id is not distinct from auth.uid() or coalesce(auth.role(), '') not in ('anon', 'authenticated') or public.is_admin()) and (
    public.is_admin()
    or exists (
      select 1
      from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
      where cp.conversation_id = p_conversation_id
        and (
          cp.user_id = p_user_id
          or vp.user_id = p_user_id
          or (
            cp.whatsapp_identity_id is not null
            and exists (
              select 1
              from public.whatsapp_identities wi
              where wi.id = cp.whatsapp_identity_id
                and (
                  wi.user_id = p_user_id
                  or exists (
                    select 1 from public.profiles pr
                     where pr.id = p_user_id
                       and pr.phone_e164 is not null
                       and pr.phone_e164 = wi.phone_e164
                      and exists (select 1 from public.verified_phones verified
                                   where verified.user_id = pr.id and verified.phone_e164 = wi.phone_e164 and verified.released_at is null)
                  )
                )
            )
          )
        )
    )
  )
$function$;

notify pgrst, 'reload schema';
