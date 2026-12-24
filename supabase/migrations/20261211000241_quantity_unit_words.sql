-- A quantity is shown with its unit word ("3 units of AC servicing") in the summaries, titles and vendor emails the
-- database writes. The words come from the published catalog; a catalog published before they existed uses the
-- defaults below, the same values as the built-in seed.
-- Down: supabase/rollbacks/20261211000241_quantity_unit_words.down.sql

create table if not exists public.catalog_unit_words (
  category_slug text not null,
  service_slug  text not null default '',
  quantity_mode text check (quantity_mode in ('count', 'none')),
  unit_singular text,
  unit_plural   text,
  primary key (category_slug, service_slug)
);
alter table public.catalog_unit_words enable row level security;
revoke all on table public.catalog_unit_words from public, anon, authenticated;
grant select on table public.catalog_unit_words to service_role;
drop policy if exists catalog_unit_words_service on public.catalog_unit_words;
create policy catalog_unit_words_service on public.catalog_unit_words for select to service_role using (true);

insert into public.catalog_unit_words (category_slug, service_slug, quantity_mode, unit_singular, unit_plural) values
  ('auto-services', '', 'none', null, null),
  ('auto-services', 'diagnostics-and-inspection', 'none', null, null),
  ('auto-services', 'engine-and-mechanical-repair', 'none', null, null),
  ('auto-services', 'auto-electrical', 'none', null, null),
  ('auto-services', 'car-ac', 'none', null, null),
  ('auto-services', 'brakes-and-suspension', 'none', null, null),
  ('auto-services', 'tyres-and-wheels', 'count', 'tyre', 'tyres'),
  ('auto-services', 'car-wash-and-detailing', 'count', 'vehicle', 'vehicles'),
  ('auto-services', 'towing', 'count', 'hour', 'hours'),
  ('auto-services', 'car-rental-with-driver', 'count', 'hour', 'hours'),
  ('auto-services', 'airport-transfer', 'count', 'passenger', 'passengers'),
  ('auto-services', 'self-drive-car-rental', 'count', 'day', 'days'),
  ('beauty-at-home', '', 'count', 'person', 'people'),
  ('beauty-at-home', 'makeup', 'count', 'person', 'people'),
  ('beauty-at-home', 'hair', 'count', 'person', 'people'),
  ('beauty-at-home', 'gele', 'count', 'person', 'people'),
  ('beauty-at-home', 'nails', 'count', 'person', 'people'),
  ('beauty-at-home', 'lashes', 'count', 'person', 'people'),
  ('beauty-at-home', 'barbing', 'count', 'person', 'people'),
  ('car-hire', '', 'none', null, null),
  ('car-hire', 'hourly-with-driver', 'count', 'hour', 'hours'),
  ('car-hire', 'daily-with-driver', 'count', 'day', 'days'),
  ('car-hire', 'airport-transfer', 'count', 'passenger', 'passengers'),
  ('car-hire', 'wedding-car', 'count', 'vehicle', 'vehicles'),
  ('carpentry', '', 'count', 'item', 'items'),
  ('carpentry', 'custom-furniture', 'count', 'piece', 'pieces'),
  ('carpentry', 'kitchen-cabinets', 'none', null, null),
  ('carpentry', 'pop-and-ceilings', 'count', 'square metre', 'square metres'),
  ('carpentry', 'painting', 'count', 'square metre', 'square metres'),
  ('carpentry', 'doors-and-frames', 'count', 'door', 'doors'),
  ('carpentry', 'wall-panelling', 'count', 'square metre', 'square metres'),
  ('carpentry', 'flooring', 'count', 'square metre', 'square metres'),
  ('events', '', 'count', 'guest', 'guests'),
  ('events', 'catering', 'count', 'guest', 'guests'),
  ('events', 'small-chops', 'count', 'guest', 'guests'),
  ('events', 'cakes', 'count', 'cake', 'cakes'),
  ('events', 'drinks-bar', 'count', 'guest', 'guests'),
  ('events', 'photography', 'none', null, null),
  ('events', 'videography', 'none', null, null),
  ('events', 'mc', 'count', 'hour', 'hours'),
  ('events', 'dj', 'count', 'hour', 'hours'),
  ('events', 'live-band', 'count', 'hour', 'hours'),
  ('events', 'decor', 'count', 'guest', 'guests'),
  ('events', 'makeup-gele', 'count', 'person', 'people'),
  ('events', 'canopy-chairs-tables', 'count', 'guest', 'guests'),
  ('events', 'event-planning', 'none', null, null),
  ('events', 'ushers', 'count', 'usher', 'ushers'),
  ('events', 'sound-lighting', 'none', null, null),
  ('events', 'venue', 'count', 'guest', 'guests'),
  ('home-care', '', 'count', 'unit', 'units'),
  ('home-care', 'deep-cleaning', 'count', 'bedroom', 'bedrooms'),
  ('home-care', 'laundry', 'count', 'item', 'items'),
  ('home-care', 'ac-servicing', 'count', 'unit', 'units'),
  ('home-care', 'fumigation', 'count', 'room', 'rooms'),
  ('home-care', 'ac-repair', 'count', 'unit', 'units'),
  ('home-care', 'refrigerator-freezer-repair', 'count', 'appliance', 'appliances'),
  ('home-care', 'plumbing', 'none', null, null),
  ('home-care', 'electrical', 'none', null, null),
  ('home-care', 'solar-inverter', 'count', 'unit', 'units'),
  ('home-care', 'generator-repair-servicing', 'count', 'generator', 'generators'),
  ('professional-services', '', 'count', 'hour', 'hours'),
  ('professional-services', 'hourly-consultation', 'count', 'hour', 'hours'),
  ('professional-services', 'project-package', 'none', null, null),
  ('real-estate', '', 'count', 'property', 'properties'),
  ('real-estate', 'property-viewing', 'count', 'property', 'properties'),
  ('security', '', 'count', 'guard', 'guards'),
  ('security', 'guards', 'count', 'guard', 'guards'),
  ('security', 'bouncers', 'count', 'bouncer', 'bouncers'),
  ('security', 'cctv-monitoring', 'none', null, null),
  ('security', 'patrol', 'count', 'hour', 'hours'),
  ('security', 'armed-escort', 'count', 'hour', 'hours'),
  ('shortlets', '', 'count', 'night', 'nights'),
  ('shortlets', 'nightly', 'count', 'night', 'nights'),
  ('shortlets', 'weekly', 'none', null, null),
  ('shortlets', 'monthly', 'none', null, null),
  ('shortlets', 'airport-pickup', 'count', 'passenger', 'passengers'),
  ('shortlets', 'cleaning', 'none', null, null),
  ('tailoring', '', 'count', 'piece', 'pieces'),
  ('tailoring', 'custom-tailoring', 'count', 'outfit', 'outfits'),
  ('tailoring', 'alterations-and-repairs', 'count', 'piece', 'pieces'),
  ('tailoring', 'embroidery-and-beading', 'count', 'piece', 'pieces'),
  ('tailoring', 'bulk-aso-ebi', 'count', 'outfit', 'outfits'),
  ('tutors', '', 'count', 'session', 'sessions'),
  ('tutors', 'home-lessons', 'count', 'hour', 'hours'),
  ('tutors', 'online-lessons', 'count', 'hour', 'hours')
on conflict (category_slug, service_slug) do nothing;

create or replace function public.catalog_quantity_phrase(p_category text, p_service text, p_name text, p_quantity integer)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cat jsonb;
  v_words jsonb;
  v_word text;
begin
  if coalesce(auth.role(), '') = 'anon' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select c into v_cat
    from (select snapshot from public.catalog_versions
           where snapshot->>'format' = 'p80' and published_at is not null and archived_at is null
           order by version_number desc limit 1) v,
         jsonb_array_elements(v.snapshot->'categories') c
   where c->>'category_slug' = p_category;
  -- The published service, then the default for it, then the category's.
  select s into v_words from jsonb_array_elements(coalesce(v_cat->'services', '[]'::jsonb)) s
   where s->>'slug' = p_service and (s ? 'quantity_mode' or s ? 'unit_plural');
  if v_words is null then
    select to_jsonb(w) into v_words from public.catalog_unit_words w
     where w.category_slug = p_category and w.service_slug = p_service;
  end if;
  if v_words is null and (v_cat ? 'quantity_mode' or v_cat ? 'unit_plural') then
    v_words := v_cat;
  end if;
  if v_words is null then
    select to_jsonb(w) into v_words from public.catalog_unit_words w
     where w.category_slug = p_category and w.service_slug = '';
  end if;
  if p_quantity is null or v_words->>'quantity_mode' = 'none' then
    return p_name;
  end if;
  v_word := case when p_quantity = 1 then coalesce(v_words->>'unit_singular', v_words->>'unit_plural')
                 else coalesce(v_words->>'unit_plural', v_words->>'unit_singular') end;
  return case when nullif(btrim(v_word), '') is null then p_name || ' × ' || p_quantity
              else p_quantity || ' ' || v_word || ' of ' || p_name end;
end;
$$;
revoke all on function public.catalog_quantity_phrase(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.catalog_quantity_phrase(text, text, text, integer) to service_role;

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
           public.catalog_quantity_phrase(p_category_slug, i->>'serviceSlug', coalesce(nullif(btrim(i->>'serviceName'), ''), initcap(replace(i->>'serviceSlug', '-', ' '))),
             greatest(coalesce(nullif(i->>'quantity', '')::integer, 1), 1)), ', ')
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

create or replace function public.vendor_event_email_facts(p_outbox_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_event text;
  v_data jsonb;
  v_user text;
  v_lead_id uuid;
  v_req_id uuid;
  v_conv_id uuid;
  v_booking_id uuid;
  v_quote_id uuid;
  v_expires timestamptz;
  v_r public.requests;
  v_s jsonb;
  v_attrs jsonb;
  v_title text;
  v_service text;
  v_area text;
  v_needed text;
  v_first text;
  v_total bigint;
  v_when text;
  v_out jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select n.event_type, coalesce(n.data, '{}'::jsonb), n.user_id
    into v_event, v_data, v_user
    from public.vendor_status_emails e
    join public.notifications n on n.id = e.notification_id
   where e.id = p_outbox_id;
  if not found then
    return '{}'::jsonb;
  end if;

  v_out := jsonb_build_object('eventType', lower(left(coalesce(v_event, ''), 60)));

  v_lead_id    := public.email_safe_uuid(coalesce(v_data->>'lead_id', v_data->>'leadId'));
  v_req_id     := public.email_safe_uuid(coalesce(v_data->>'request_id', v_data->>'requestId'));
  v_conv_id    := public.email_safe_uuid(coalesce(v_data->>'conversation_id', v_data->>'conversationId'));
  v_booking_id := public.email_safe_uuid(coalesce(v_data->>'booking_id', v_data->>'bookingId'));
  v_quote_id   := public.email_safe_uuid(coalesce(v_data->>'quote_id', v_data->>'quoteId'));

  -- A lead belongs to this vendor or it is not used.
  if v_lead_id is not null then
    select vl.request_id, vl.expires_at into v_req_id, v_expires
      from public.vendor_leads vl
      join public.vendor_profiles vp on vp.id = vl.vendor_profile_id
     where vl.id = v_lead_id and vp.user_id::text = v_user;
    if not found then
      v_lead_id := null;
    end if;
  end if;
  if v_lead_id is null and v_req_id is not null then
    select vl.id, vl.expires_at into v_lead_id, v_expires
      from public.vendor_leads vl
      join public.vendor_profiles vp on vp.id = vl.vendor_profile_id
     where vl.request_id = v_req_id and vp.user_id::text = v_user
     order by vl.created_at desc
     limit 1;
  end if;
  if v_conv_id is not null and v_req_id is null then
    select c.request_id into v_req_id from public.conversations c where c.id = v_conv_id;
  end if;

  if v_lead_id is not null then
    v_out := v_out || jsonb_build_object('leadId', v_lead_id);
  end if;
  if v_conv_id is not null then
    v_out := v_out || jsonb_build_object('conversationId', v_conv_id);
  end if;
  if v_booking_id is not null then
    v_out := v_out || jsonb_build_object('bookingId', v_booking_id);
  end if;

  if v_req_id is not null then
    select * into v_r from public.requests r where r.id = v_req_id;
    if found then
      v_s := coalesce(v_r.need_payload->'structured', '{}'::jsonb);
      v_attrs := coalesce(v_s->'attributes', '{}'::jsonb);

      v_title := left(nullif(btrim(coalesce(v_r.need_payload->>'title', '')), ''), 120);
      if v_title is not null then
        v_out := v_out || jsonb_build_object('requestTitle', public.mask_contact_text(v_title));
      end if;

      -- Service and quantity: each item as "Name × n", else the category. Never the stored summary (it ends in a budget line).
      select string_agg(
               public.catalog_quantity_phrase(v_r.category_slug, i->>'serviceSlug', coalesce(nullif(btrim(i->>'serviceName'), ''), sv.name, initcap(replace(i->>'serviceSlug', '-', ' '))),
                 greatest(coalesce(nullif(i->>'quantity', '')::integer, 1), 1)), ', ')
        into v_service
        from jsonb_array_elements(case when jsonb_typeof(v_s->'items') = 'array' then v_s->'items' else '[]'::jsonb end) i
        left join public.services sv
          on sv.slug = i->>'serviceSlug'
         and sv.category_id = (select c.id from public.categories c where c.slug = v_r.category_slug)
       where coalesce(i->>'serviceSlug', '') <> '';
      if v_service is null then
        select coalesce(nullif(btrim(v_r.need_payload->>'categoryName'), ''), c.name)
          into v_service from public.categories c where c.slug = v_r.category_slug;
      end if;
      if v_service is not null then
        v_out := v_out || jsonb_build_object('service', left(v_service, 160));
      end if;

      -- Area name, never the street address.
      select a.name into v_area from public.areas a where a.slug = v_r.area_slug;
      v_area := coalesce(v_area,
        nullif(btrim(initcap(replace(split_part(coalesce(nullif(v_s->>'locationSlug', ''), v_r.area_slug, ''), ':', 2), '-', ' '))), ''),
        nullif(btrim(initcap(replace(coalesce(v_r.area_slug, ''), '-', ' '))), ''));
      if v_area is not null then
        v_out := v_out || jsonb_build_object('area', left(v_area, 80));
      end if;

      -- When the buyer needs the job (written, so a run of digits is not hidden by the contact filter).
      if v_s->>'startDate' ~ '^\d{4}-\d{2}-\d{2}$' then
        v_needed := to_char((v_s->>'startDate')::date, 'Dy DD Mon YYYY');
        if v_s->>'startTime' ~ '^\d{2}:\d{2}$' then
          v_needed := v_needed || ', ' || (v_s->>'startTime');
        end if;
        v_out := v_out || jsonb_build_object('needed', v_needed);
      end if;

      if v_expires is not null then
        v_out := v_out || jsonb_build_object('expiresAt', to_char(v_expires at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
      end if;

      if v_attrs->>'inspection_requested' = 'true' then
        v_out := v_out || jsonb_build_object('inspectionRequested', true);
        if coalesce(v_attrs->>'inspection_date', '') ~ '^\d{4}-\d{2}-\d{2}$' then
          v_when := to_char((v_attrs->>'inspection_date')::date, 'Dy DD Mon YYYY');
          if coalesce(v_attrs->>'inspection_time', '') ~ '^\d{2}:\d{2}$' then
            v_when := v_when || ', ' || (v_attrs->>'inspection_time');
          end if;
          v_out := v_out || jsonb_build_object('inspectionWhen', v_when);
        end if;
      end if;

      -- The buyer's first name only.
      select nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), '') into v_first
        from public.profiles p where p.id = v_r.buyer_user_id;
      if v_first is not null then
        v_out := v_out || jsonb_build_object('buyerFirstName', left(v_first, 40));
      end if;
    end if;
  end if;

  -- The vendor's own quote total, when the event names the quote.
  if v_quote_id is not null then
    select q.amount_minor into v_total
      from public.quotes q
      join public.vendor_profiles vp on vp.id = q.vendor_profile_id
     where q.id = v_quote_id and vp.user_id::text = v_user;
    if v_total is not null and v_total > 0 then
      v_out := v_out || jsonb_build_object('quoteTotalMinor', v_total, 'currency', 'NGN');
    end if;
  end if;

  -- Fields some events carry themselves (payout amount, plan name, booking or visit time).
  if coalesce(v_data->>'amount_minor', '') ~ '^\d{1,12}$' and (v_data->>'amount_minor')::bigint > 0 then
    v_out := v_out || jsonb_build_object('amountMinor', (v_data->>'amount_minor')::bigint, 'currency', 'NGN');
  end if;
  if nullif(btrim(coalesce(v_data->>'plan_name', '')), '') is not null then
    v_out := v_out || jsonb_build_object('planName', left(btrim(v_data->>'plan_name'), 60));
  end if;
  if nullif(btrim(coalesce(v_data->>'when', '')), '') is not null then
    v_out := v_out || jsonb_build_object('when', left(btrim(v_data->>'when'), 60));
  end if;

  return v_out;
end;
$$;

create or replace function public.catalog_p80_validate_doc(p_doc jsonb)
returns text
language plpgsql
immutable
as $$
declare
  v_status text;
begin
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then
    return 'invalid_category';
  end if;
  if octet_length(p_doc::text) > 400000 then
    return 'category_too_large';
  end if;
  if coalesce(p_doc ->> 'category_slug', '') !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' then
    return 'invalid_slug';
  end if;
  if char_length(btrim(coalesce(p_doc ->> 'category_name', ''))) = 0 then
    return 'name_required';
  end if;
  if jsonb_typeof(p_doc -> 'types') is distinct from 'array' or jsonb_array_length(p_doc -> 'types') = 0 then
    return 'types_required';
  end if;
  if jsonb_typeof(p_doc -> 'services') is distinct from 'array' or jsonb_array_length(p_doc -> 'services') = 0 then
    return 'services_required';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_doc -> 'services') s
     where coalesce(s ->> 'quantity_mode', 'count') not in ('count', 'none')
        or char_length(coalesce(s ->> 'unit_singular', '')) > 30
        or char_length(coalesce(s ->> 'unit_plural', '')) > 30
        or (s ->> 'suggested_min')::numeric > (s ->> 'suggested_max')::numeric
        or (s ->> 'quantity_min')::numeric > (s ->> 'quantity_max')::numeric
  ) then
    return 'invalid_quantity_settings';
  end if;
  v_status := coalesce(p_doc ->> 'status', 'live');
  if v_status not in ('draft', 'pilot', 'live', 'active', 'paused', 'archived') then
    return 'invalid_status';
  end if;
  if v_status = 'archived' and coalesce(p_doc ->> 'redirect_slug', '') !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' then
    return 'redirect_required';
  end if;
  return null;
end;
$$;


-- The buyer's request title for a single service: the same words.
alter function public.buyer_get_request_detail(uuid) rename to buyer_get_request_detail_pre241;
revoke all on function public.buyer_get_request_detail_pre241(uuid) from public, anon, authenticated;
grant execute on function public.buyer_get_request_detail_pre241(uuid) to service_role;

create function public.buyer_get_request_detail(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- The wrapped function checks that the caller owns the request.
  v_row jsonb := public.buyer_get_request_detail_pre241(p_request_id);
  v_svc jsonb := v_row->'services'->0;
begin
  if jsonb_array_length(coalesce(v_row->'services', '[]'::jsonb)) = 1 then
    v_row := v_row || jsonb_build_object('title', public.catalog_quantity_phrase(
      v_row->'category'->>'slug', v_svc->>'slug', v_svc->>'name', (v_svc->>'quantity')::integer));
  end if;
  return v_row;
end;
$$;
revoke all on function public.buyer_get_request_detail(uuid) from public, anon;
grant execute on function public.buyer_get_request_detail(uuid) to authenticated, service_role;
