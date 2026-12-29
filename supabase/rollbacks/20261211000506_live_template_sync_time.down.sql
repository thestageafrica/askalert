-- Takes back 20261211000506_live_template_sync_time.sql

CREATE OR REPLACE FUNCTION public.admin_live_templates()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'synced_at', (select max(synced_at) from public.whatsapp_live_templates),
    'templates', (select coalesce(jsonb_object_agg(x.name, jsonb_build_object(
        'live_status', (x.l).status, 'live_category', (x.l).category, 'live_body', (x.l).body, 'live_buttons', (x.l).buttons, 'variable_style', (x.l).variable_style,
        'our_body', x.ours, 'do_not_use', x.do_not_use,
        'category_differs', (x.l).name is not null and (x.l).category is distinct from x.category,
        'differs', case when (x.l).name is null then '[]'::jsonb else to_jsonb(array_remove(array[
          case when (x.l).body is distinct from x.ours then 'text' end,
          case when (x.l).variable_style = 'named' then 'variables have names' end,
          case when (x.l).language <> x.language_code then 'language' end,
          case when (x.l).buttons is not null and (select coalesce(jsonb_agg(jsonb_build_array(b ->> 'type', b ->> 'text', b ->> 'url')), '[]'::jsonb) from jsonb_array_elements((x.l).buttons) b)
            <> (select coalesce(jsonb_agg(jsonb_build_array(b ->> 'type', b ->> 'text', b ->> 'url')), '[]'::jsonb) from jsonb_array_elements(x.buttons) b) then 'buttons' end], null)) end)), '{}'::jsonb)
      from (select t.name, t.category, t.language_code, t.buttons, t.do_not_use, public.wa_numbered_body(t.body, t.variable_names) as ours,
                   public.wa_live_template(t.name, t.language_code) as l from public.whatsapp_templates t) x),
    'unknown', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'language', l.language, 'category', l.category, 'status', l.status, 'body', l.body) order by l.name), '[]'::jsonb)
      from public.whatsapp_live_templates l where not exists (select 1 from public.whatsapp_templates t where t.name = l.name)));
end;
$function$;


notify pgrst, 'reload schema';
