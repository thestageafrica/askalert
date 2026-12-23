-- Rollback of 20261211000193_lockdown_caller_checks. This re-opens what the migration closed.

drop function public.get_profile_avatar(uuid, uuid);
alter function public.get_profile_avatar_pre193(uuid, uuid) rename to get_profile_avatar;
grant execute on function public.get_profile_avatar(uuid, uuid) to authenticated;

drop function public.get_app_setting(text);
alter function public.get_app_setting_pre193(text) rename to get_app_setting;
grant execute on function public.get_app_setting(text) to authenticated;

drop function public.admin_get_vendor_state(uuid);
alter function public.admin_get_vendor_state_pre193(uuid) rename to admin_get_vendor_state;
grant execute on function public.admin_get_vendor_state(uuid) to authenticated;

drop function public.admin_request_lifecycle(uuid);
alter function public.admin_request_lifecycle_pre193(uuid) rename to admin_request_lifecycle;
grant execute on function public.admin_request_lifecycle(uuid) to authenticated;

drop function public.get_whatsapp_first_contact_settings();
alter function public.get_whatsapp_first_contact_settings_pre193() rename to get_whatsapp_first_contact_settings;
grant execute on function public.get_whatsapp_first_contact_settings() to authenticated;

CREATE OR REPLACE FUNCTION public.buyer_owns_request(p_request_id uuid, p_user_id uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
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
                  )
                )
            )
          )
        )
    );
$function$;

CREATE OR REPLACE FUNCTION public.conversation_user_is_participant(p_conversation_id uuid, p_user_id uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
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
                  )
                )
            )
          )
        )
    );
$function$;

notify pgrst, 'reload schema';
