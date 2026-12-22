-- Migration 160: one effective state for a vendor copy of a WhatsApp template, and a read for the admin templates page.
--
-- Before: wa_vendor_template_flags() returned the raw switch. A copy whose switch was on but whose Meta status was not 'approved' was
-- chosen by the worker and then refused by the sender (template_not_approved), so that vendor message was not sent at all.
-- Now: the function returns the EFFECTIVE flag, true only when the super admin's switch is on AND whatsapp_templates.status is
-- 'approved'. Anything else (switch off, draft, submitted, rejected, paused, disabled) means the worker keeps sending the original
-- template. The Disable button on the templates page and a Meta status change therefore stop a copy without a second control.
-- admin_vendor_template_switches(): admin read of the four switches for the page (raw switch, registry status, who changed it last and
-- when). No message text, no ids of people. Down: supabase/rollbacks/20261211000160_vendor_template_effective_state.down.sql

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
    select jsonb_object_agg(substr(s.key, 20), (s.value #>> '{}')::boolean and coalesce(t.status = 'approved', false))
      from public.app_settings s
      left join public.whatsapp_templates t on t.name = substr(s.key, 20) and t.language_code = 'en'
     where left(s.key, 19) = 'wa_vendor_template_' and jsonb_typeof(s.value) = 'boolean'
  ), '{}'::jsonb);
end;
$$;
revoke all on function public.wa_vendor_template_flags() from public, anon, authenticated;
grant execute on function public.wa_vendor_template_flags() to service_role;

create or replace function public.admin_vendor_template_switches()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_name text;
  v_enabled boolean;
  v_status text;
  v_by text;
  v_at timestamptz;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  for v_name in
    select t.name from public.whatsapp_templates t
     where t.language_code = 'en' and t.audience = 'vendor' and t.name like '%\_vendor'
       and exists (select 1 from public.app_settings s where s.key = 'wa_vendor_template_' || t.name)
     order by t.name
  loop
    select coalesce((select (s.value #>> '{}')::boolean from public.app_settings s
                      where s.key = 'wa_vendor_template_' || v_name and jsonb_typeof(s.value) = 'boolean'), false)
      into v_enabled;
    select t.status into v_status from public.whatsapp_templates t where t.name = v_name and t.language_code = 'en';
    select coalesce(nullif(p.display_name, ''), u.email::text), a.changed_at
      into v_by, v_at
      from public.global_switch_audit a
      left join public.profiles p on p.id = a.actor
      left join auth.users u on u.id = a.actor
     where a.key = 'wa_vendor_template_' || v_name
     order by a.changed_at desc
     limit 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'name', v_name, 'enabled', v_enabled, 'status', v_status, 'changed_by', v_by, 'changed_at', v_at));
    v_by := null;
    v_at := null;
  end loop;
  return v_out;
end;
$$;
revoke all on function public.admin_vendor_template_switches() from public, anon;
grant execute on function public.admin_vendor_template_switches() to authenticated;
