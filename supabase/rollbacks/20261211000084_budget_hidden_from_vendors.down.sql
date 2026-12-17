-- Down for 20261211000084. It gives vendors the buyer's budget again; cleaned text is not restored.
drop function if exists public.vendor_list_leads();
alter function public.vendor_list_leads_pre84() rename to vendor_list_leads;
grant execute on function public.vendor_list_leads() to authenticated, service_role;
drop function if exists public.vendor_get_lead(uuid);
alter function public.vendor_get_lead_pre84(uuid) rename to vendor_get_lead;
grant execute on function public.vendor_get_lead(uuid) to authenticated, service_role;
grant execute on function public.negotiation_settings_for(uuid) to authenticated;
drop trigger if exists vendor_leads_strip_budget on public.vendor_leads;
drop function if exists public.vendor_leads_strip_budget();

create or replace function public.request_build_summary(
  p_category_slug text,
  p_area_slug text,
  p_budget_max_minor integer,
  p_need jsonb
)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s jsonb := coalesce(p_need->'structured', '{}'::jsonb);
  v_cat text;
  v_type text := nullif(btrim(s->>'typeName'), '');
  v_services text;
  v_attrs text[] := '{}';
  v_attr record;
  v_when text;
  v_place text;
  v_budget integer := coalesce(nullif(s->>'budgetMaxMinor', '')::integer, p_budget_max_minor);
  v_lines text[] := '{}';
begin
  if jsonb_typeof(s) <> 'object' or s = '{}'::jsonb then
    return null;
  end if;
  select c.name into v_cat from public.categories c where c.slug = p_category_slug;
  v_cat := coalesce(nullif(btrim(p_need->>'categoryName'), ''), v_cat, initcap(replace(p_category_slug, '-', ' ')));
  v_lines := array_append(v_lines, v_cat || case when v_type is not null then ' · ' || v_type else '' end);

  select string_agg(
           coalesce(nullif(btrim(i->>'serviceName'), ''), initcap(replace(i->>'serviceSlug', '-', ' ')))
           || ' × ' || greatest(coalesce(nullif(i->>'quantity', '')::integer, 1), 1)::text, ', ')
    into v_services
    from jsonb_array_elements(case when jsonb_typeof(s->'items') = 'array' then s->'items' else '[]'::jsonb end) i
   where coalesce(i->>'serviceSlug', '') <> '';
  if v_services is not null then
    v_lines := array_append(v_lines, v_services);
  end if;

  if jsonb_typeof(s->'attributes') = 'object' then
    for v_attr in
      select key, btrim(value) as value
        from jsonb_each_text(s->'attributes')
       where btrim(value) <> '' and value !~ '^[\[{]' and key !~* '^(inspection|skip|consent)'
       order by (key = 'problem') desc, key
       limit 4
    loop
      v_attrs := array_append(v_attrs,
        initcap(replace(regexp_replace(v_attr.key, '([a-z])([A-Z])', '\1 \2', 'g'), '_', ' '))
        || ': ' || left(regexp_replace(v_attr.value, '\s+', ' ', 'g'), 200));
    end loop;
    v_lines := v_lines || v_attrs;
  end if;

  if nullif(s->>'startDate', '') is not null then
    -- Written dates (20 Dec 2026): a run of digits like 2026-12-20 09:00 would be hidden by the contact filter.
    begin
      v_when := to_char((s->>'startDate')::date, 'DD Mon YYYY');
    exception when others then
      v_when := s->>'startDate';
    end;
    v_when := v_when || coalesce(', ' || nullif(s->>'startTime', ''), '');
    if nullif(s->>'endDate', '') is not null then
      begin
        v_when := v_when || ' to ' || to_char((s->>'endDate')::date, 'DD Mon YYYY');
      exception when others then
        v_when := v_when || ' to ' || (s->>'endDate');
      end;
    end if;
    v_lines := array_append(v_lines, 'Needed: ' || v_when);
  end if;

  -- Area only. The street address stays private until the job is booked.
  v_place := initcap(replace(split_part(coalesce(nullif(s->>'locationSlug', ''), p_area_slug, ''), ':', 2), '-', ' '));
  if v_place is not null and btrim(v_place) <> '' then
    v_lines := array_append(v_lines, v_place || ', Lagos');
  end if;
  v_lines := array_append(v_lines,
    case when coalesce(v_budget, 0) > 0
         then 'Budget: ₦' || to_char(v_budget / 100, 'FM999G999G999G990')
         else 'Budget: not set' end);
  return array_to_string(v_lines, E'\n');
end;
$$;

create or replace function public.requests_fill_summary()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v text;
begin
  if new.need_payload is null then
    return new;
  end if;
  if coalesce(btrim(new.need_payload->>'summary'), '') = ''
     or new.need_payload->>'summaryAuto' = 'true' then
    v := public.request_build_summary(new.category_slug, new.area_slug, new.budget_max_minor, new.need_payload);
    if v is not null and v <> '' then
      new.need_payload := new.need_payload || jsonb_build_object('summary', v, 'summaryAuto', true);
    end if;
  end if;
  return new;
end;
$$;

drop function if exists public.vendor_safe_json(jsonb);
drop function if exists public.vendor_safe_text(text);
