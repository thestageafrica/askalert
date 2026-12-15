-- =============================================================================
-- A request made in the app carried only a title ("House · Plumbing") as its summary, so the
-- vendor's WhatsApp alert, the lead card and the booking card had none of the details. The summary
-- is now built on the server from the request: category and type, each service and quantity, the
-- buyer's own words (the problem), the date and time, the place and the budget. It is written when
-- the request is created or edited, and marked summaryAuto so an edit rebuilds it. Requests that
-- already have a summary (WhatsApp captures) are left alone.
-- Down: supabase/rollbacks/20261211000054_rich_request_summary.down.sql
-- =============================================================================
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
revoke all on function public.request_build_summary(text, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.request_build_summary(text, text, integer, jsonb) to service_role;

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
drop trigger if exists requests_fill_summary on public.requests;
create trigger requests_fill_summary
  before insert or update of need_payload on public.requests
  for each row execute function public.requests_fill_summary();

-- Requests and leads already sent without a summary get one.
update public.requests r
   set need_payload = r.need_payload
 where jsonb_typeof(r.need_payload->'structured') = 'object'
   and coalesce(btrim(r.need_payload->>'summary'), '') = '';

update public.vendor_leads l
   set payload = l.payload || jsonb_build_object('summary', r.need_payload->>'summary')
  from public.requests r
 where r.id = l.request_id
   and r.need_payload->>'summaryAuto' = 'true'
   and position(E'\n' in coalesce(l.payload->>'summary', '')) = 0;

-- The WhatsApp alert is the lead card: reference, then the details, then Quote / Ask / Decline.
create or replace function public.request_enqueue_vendor_lead_whatsapp(
  p_lead_id uuid,
  p_identity_id uuid,
  p_lead_ref text,
  p_summary text,
  p_category_slug text,
  p_area_slug text,
  p_quantity integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wi public.whatsapp_identities;
  v_window_open boolean := false;
  v_mode text;
  v_payload jsonb;
  v_outbox_id uuid;
  v_template_ok boolean := false;
  v_qty_text text;
begin
  select * into v_wi from public.whatsapp_identities where id = p_identity_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_identity');
  end if;
  if v_wi.opted_out_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'opted_out');
  end if;
  if coalesce(v_wi.blocked, false) then
    return jsonb_build_object('ok', false, 'reason', 'blocked');
  end if;
  if coalesce(v_wi.unreachable, false) then
    return jsonb_build_object('ok', false, 'reason', 'unreachable');
  end if;

  v_window_open := v_wi.last_inbound_at is not null
    and v_wi.last_inbound_at > timezone('utc', now()) - interval '23 hours 55 minutes';

  v_qty_text := greatest(coalesce(p_quantity, 1), 1)::text || ' unit'
    || case when greatest(coalesce(p_quantity, 1), 1) = 1 then '' else 's' end;

  if v_window_open then
    v_mode := 'interactive';
    v_payload := jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'interactive_buttons',
      'body', left(
        case when btrim(coalesce(p_summary, '')) ~* '^new askalert lead' then btrim(p_summary)
             else 'New AskAlert lead' || E'\n' || coalesce('Ref: ' || nullif(btrim(p_lead_ref), '') || E'\n', '')
                  || coalesce(nullif(btrim(p_summary), ''), 'Open the lead in the app for details.') end, 900),
      'buttons', jsonb_build_array(
        jsonb_build_object('id', 'lead:quote:' || p_lead_id::text, 'title', 'Quote'),
        jsonb_build_object('id', 'lead:ask:' || p_lead_id::text, 'title', 'Ask'),
        jsonb_build_object('id', 'lead:decline:' || p_lead_id::text, 'title', 'Decline')
      ),
      'leadId', p_lead_id,
      'leadRef', p_lead_ref
    );
  else
    select exists (
      select 1 from public.whatsapp_templates t
       where t.name = 'askalert_vendor_lead'
         and t.language_code = 'en'
         and t.status = 'approved'
    ) into v_template_ok;
    if not v_template_ok then
      return jsonb_build_object('ok', false, 'reason', 'no_approved_template', 'mode', 'template');
    end if;
    v_mode := 'template';
    v_payload := jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'template',
      'notificationEvent', 'lead_alert',
      'templateName', 'askalert_vendor_lead',
      'leadId', p_lead_id,
      'leadRef', p_lead_ref,
      'templateValues', jsonb_build_object(
        'lead_ref', left(coalesce(p_lead_ref, p_lead_id::text), 60),
        'service', left(coalesce(nullif(btrim(p_category_slug), ''), 'service'), 60),
        'quantity_text', left(v_qty_text, 60),
        'location', left(coalesce(nullif(btrim(p_area_slug), ''), 'your area'), 60)
      )
    );
  end if;

  insert into public.whatsapp_outbox (
    identity_id, idempotency_key, payload, status
  ) values (
    p_identity_id,
    'vendor-lead:' || p_lead_id::text,
    v_payload,
    'queued'
  )
  on conflict (idempotency_key) do update
    set payload = excluded.payload,
        updated_at = timezone('utc', now())
  returning id into v_outbox_id;

  return jsonb_build_object(
    'ok', true,
    'outboxId', v_outbox_id,
    'mode', v_mode,
    'windowOpen', v_window_open
  );
end;
$$;

revoke all on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
  to service_role;
