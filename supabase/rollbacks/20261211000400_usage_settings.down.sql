-- Undo 20261211000400_usage_settings.sql. Run 20261211000401's rollback first. Changed values are lost.
CREATE OR REPLACE FUNCTION public.admin_get_pricing()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_fields jsonb;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select jsonb_agg(f) into v_fields from (
    select jsonb_build_object('key', s.key, 'value', s.value_minor, 'min', s.min_minor, 'max', s.max_minor,
             'changed_by', (select split_part(u.email, '@', 1) from auth.users u where u.id = s.updated_by), 'changed_at', case when s.updated_by is not null then s.updated_at end) as f
      from public.price_settings s
    union all
    select jsonb_build_object('key', a.key, 'value', public.plan_requests(a.plan_id), 'min', a.lo, 'max', a.hi,
             'changed_by', (select split_part(u.email, '@', 1) from public.price_changes c join auth.users u on u.id = c.changed_by where c.key = a.key order by c.id desc limit 1),
             'changed_at', (select c.created_at from public.price_changes c where c.key = a.key order by c.id desc limit 1))
      from (values ('buyer_free_requests', 'plan_buyer_free', 0, 100), ('buyer_starter_requests', 'plan_buyer_starter', 1, 500)) as a(key, plan_id, lo, hi)
  ) x;
  return jsonb_build_object('fields', v_fields,
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'key', h.key, 'old', h.old_value, 'new', h.new_value, 'reason', h.reason,
        'by', (select split_part(u.email, '@', 1) from auth.users u where u.id = h.changed_by), 'at', h.created_at) order by h.id desc)
      from (select * from public.price_changes order by id desc limit 100) h), '[]'::jsonb));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_save_price(p_key text, p_value integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  s public.price_settings; v public.plan_versions; v_plan text; v_old integer; v_min integer; v_max integer;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  v_plan := case p_key when 'buyer_free_requests' then 'plan_buyer_free' when 'buyer_starter_requests' then 'plan_buyer_starter' end;
  if v_plan is not null then
    perform pg_advisory_xact_lock(hashtext('price:' || p_key));
    select * into v from public.plan_versions where plan_id = v_plan order by version desc limit 1;
    v_old := (v.limits->>'requestsPerMonth')::integer;
    v_min := case p_key when 'buyer_free_requests' then 0 else 1 end;
    v_max := case p_key when 'buyer_free_requests' then 100 else 500 end;
  else
    select * into s from public.price_settings where key = p_key for update;
    if s.key is null then
      raise exception 'price_unknown' using errcode = '22023';
    end if;
    v_old := s.value_minor; v_min := s.min_minor; v_max := s.max_minor;
  end if;
  if p_value is null or p_value not between v_min and v_max or (v_plan is null and p_value % 100 <> 0) then
    raise exception 'out_of_bounds: % to %', v_min, v_max using errcode = '22023';
  end if;
  if p_value = v_old then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;
  if v_plan is null then
    update public.price_settings set value_minor = p_value, updated_by = auth.uid(), updated_at = timezone('utc', now()) where key = p_key;
  else
    insert into public.plan_versions (plan_id, version, price_minor, currency, period_days, limits, features, change_note)
    values (v_plan, v.version + 1, v.price_minor, v.currency, v.period_days, v.limits || jsonb_build_object('requestsPerMonth', p_value),
      case when v.features ? 'summary' then v.features || jsonb_build_object('summary', regexp_replace(v.features->>'summary', '\d+ requests', p_value || ' requests'))
           else v.features end, v_reason);
  end if;
  perform public.price_record_change(p_key, v_old::text, p_value::text, v_reason);
  return jsonb_build_object('ok', true, 'changed', true);
end;
$function$
;

drop function if exists public.admin_undo_usage_setting(text, text);
drop function if exists public.admin_save_usage_setting(text, integer, text);
drop function if exists public.admin_get_usage_settings();
drop function if exists public.service_media_settings();
drop function if exists public.app_limits();
drop function if exists public.usage_setting(text, integer);
update storage.buckets b set file_size_limit = v.bytes from (values ('chat-media', 5242880), ('case-evidence', 5242880), ('vendor-documents', 2097152),
  ('avatars-pending', 524288), ('avatars', 524288)) as v(id, bytes) where b.id = v.id;
delete from public.price_settings where not on_pricing;
alter table public.price_settings drop column if exists grp, drop column if exists unit, drop column if exists label,
  drop column if exists app_reads, drop column if exists buckets, drop column if exists on_pricing;
notify pgrst, 'reload schema';
