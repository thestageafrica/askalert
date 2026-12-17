-- The buyer's maximum budget reached vendors: the request summary ended with "Budget: ₦...", the lead kept
-- budgetMin/MaxMinor in its payload (readable by the vendor), vendor_list_leads and vendor_get_lead returned them, and
-- negotiation_settings_for gave the ceiling to any signed-in user. The budget stays on requests, for matching, the buyer
-- and admins; nothing a vendor can read carries it.
-- Down: supabase/rollbacks/20261211000084_budget_hidden_from_vendors.down.sql

-- Text a vendor may read: budget lines removed, and a figure the buyer typed next to the word "budget" hidden.
create or replace function public.vendor_safe_text(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(regexp_replace(
    regexp_replace(p_text, '(^|\n)[ \t•*-]*(max(imum)? )?budget\y[^\n]*', '', 'gi'),
    '(budget[^\n0-9₦]{0,30})(₦|ngn ?|n)?[0-9][0-9,.]*( ?(k|m|million|thousand)\y)?', '\1[amount hidden]', 'gi'), E'\n ');
$$;

-- The same for JSON: budget keys dropped, strings cleaned.
create or replace function public.vendor_safe_json(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
begin
  case jsonb_typeof(p)
    when 'object' then
      return coalesce((select jsonb_object_agg(e.key, public.vendor_safe_json(e.value)) from jsonb_each(p) e
        where e.key !~* 'budget|ceiling|walk_?away|target_?minor'), '{}'::jsonb);
    when 'array' then
      return coalesce((select jsonb_agg(public.vendor_safe_json(a.value) order by a.ordinality)
        from jsonb_array_elements(p) with ordinality a), '[]'::jsonb);
    when 'string' then
      return to_jsonb(public.vendor_safe_text(p #>> '{}'));
    else
      return p;
  end case;
end;
$$;
revoke all on function public.vendor_safe_text(text) from public, anon;
revoke all on function public.vendor_safe_json(jsonb) from public, anon;
grant execute on function public.vendor_safe_text(text) to authenticated, service_role;
grant execute on function public.vendor_safe_json(jsonb) to authenticated, service_role;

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
       where btrim(value) <> '' and value !~ '^[\[{]' and key !~* '^(inspection|skip|consent)' and key !~* 'budget|ceiling'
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
  -- No budget line: this summary is what vendors read, and the buyer's limit is never shown to them.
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
  -- Whoever wrote the summary (the app, a WhatsApp capture), vendors read it: no budget in it.
  if new.need_payload ? 'summary' then
    new.need_payload := jsonb_set(new.need_payload, '{summary}', to_jsonb(public.vendor_safe_text(new.need_payload->>'summary')));
  end if;
  return new;
end;
$$;

-- Stored summaries, rebuilt or cleaned.
update public.requests r
   set need_payload = r.need_payload
 where r.need_payload->>'summaryAuto' = 'true' or coalesce(r.need_payload->>'summary', '') ~* 'budget';

-- A vendor can read their own lead rows, so the stored payload itself must be clean.
create or replace function public.vendor_leads_strip_budget()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.payload := public.vendor_safe_json(new.payload);
  return new;
end;
$$;
drop trigger if exists vendor_leads_strip_budget on public.vendor_leads;
create trigger vendor_leads_strip_budget
  before insert or update of payload on public.vendor_leads
  for each row execute function public.vendor_leads_strip_budget();

update public.vendor_leads l
   set payload = l.payload || case when r.need_payload->>'summaryAuto' = 'true'
                                   then jsonb_build_object('summary', r.need_payload->>'summary') else '{}'::jsonb end
  from public.requests r
 where r.id = l.request_id;
update public.vendor_leads set payload = payload where request_id is null;

alter function public.vendor_list_leads() rename to vendor_list_leads_pre84;
revoke all on function public.vendor_list_leads_pre84() from public, anon, authenticated;
create function public.vendor_list_leads()
returns jsonb language sql stable security definer set search_path = public
as $$ select public.vendor_safe_json(public.vendor_list_leads_pre84()); $$;
revoke all on function public.vendor_list_leads() from public, anon;
grant execute on function public.vendor_list_leads() to authenticated, service_role;

alter function public.vendor_get_lead(uuid) rename to vendor_get_lead_pre84;
revoke all on function public.vendor_get_lead_pre84(uuid) from public, anon, authenticated;
create function public.vendor_get_lead(p_lead_id uuid)
returns jsonb language sql security definer set search_path = public
as $$ select public.vendor_safe_json(public.vendor_get_lead_pre84(p_lead_id)); $$;
revoke all on function public.vendor_get_lead(uuid) from public, anon;
grant execute on function public.vendor_get_lead(uuid) to authenticated, service_role;

-- It had no check of who was asking. Only other database functions use it.
revoke all on function public.negotiation_settings_for(uuid) from public, anon, authenticated;

-- Alerts still waiting to be sent, and lead summaries already copied into a chat.
update public.whatsapp_outbox
   set payload = jsonb_set(payload, '{body}', to_jsonb(public.vendor_safe_text(payload->>'body')))
 where idempotency_key like 'vendor-lead:%' and status <> 'sent' and payload->>'body' ~* 'budget';
update public.messages m
   set body = public.vendor_safe_text(m.body)
  from public.conversations c
 where c.id = m.conversation_id and c.kind = 'buyer_vendor'
   and m.sender_role not in ('buyer', 'vendor') and m.body ~* 'budget: ';
