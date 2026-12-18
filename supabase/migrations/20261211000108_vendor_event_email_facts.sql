-- Vendor event emails get real, structured bodies (service and quantity, area, when needed, time left, the inspection line,
-- the buyer's first name, the request title) instead of repeating the in-app notice text.
-- vendor_event_email_facts(outbox_id) looks those facts up for one queued email and returns them as JSON. It is called by
-- the send-vendor-status-email Edge Function (service role only).
--
-- What it never returns: the buyer's budget, minimum, maximum or range; any contact detail; the text of a chat message.
-- The lead's service line is built from the request's items and category, not from the stored summary, because the summary
-- ends with a "Budget:" line. Reads only: no table changes.
-- Down: supabase/rollbacks/20261211000108_vendor_event_email_facts.down.sql

create or replace function public.email_safe_uuid(p_value text)
returns uuid
language sql
immutable
as $$
  select case
    when p_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_value::uuid
    else null
  end;
$$;

revoke all on function public.email_safe_uuid(text) from public, anon, authenticated;
grant execute on function public.email_safe_uuid(text) to service_role;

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
               coalesce(nullif(btrim(i->>'serviceName'), ''), sv.name, initcap(replace(i->>'serviceSlug', '-', ' ')))
               || ' × ' || greatest(coalesce(nullif(i->>'quantity', '')::integer, 1), 1)::text, ', ')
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

revoke all on function public.vendor_event_email_facts(uuid) from public, anon, authenticated;
grant execute on function public.vendor_event_email_facts(uuid) to service_role;
