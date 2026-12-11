-- =============================================================================
-- R3: vendor_list_bookings also returns the service (category) slug and name, so the vendor
-- bookings screen can filter by service.
-- Down: supabase/rollbacks/20261211000009_vendor_bookings_service.down.sql
-- =============================================================================

create or replace function public.vendor_list_bookings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb)
    into v_rows
  from (
    select
      coalesce(b.scheduled_at, b.created_at) as sort_at,
      jsonb_build_object(
        'id', b.id,
        'kind', 'booking',
        'mission_id', b.mission_id,
        'offer_id', b.offer_id,
        'request_id', m.request_id,
        'status', b.status::text,
        'total_minor', b.total_minor,
        'currency', b.currency,
        'buyer_user_id', b.buyer_user_id,
        'scheduled_at', b.scheduled_at,
        'started_at', b.started_at,
        'completed_at', b.completed_at,
        'buyer_confirmed_at', b.buyer_confirmed_at,
        'slot_label', b.slot_label,
        'created_at', b.created_at,
        'summary', coalesce(
          nullif(btrim(r.need_payload->>'summary'), ''),
          nullif(btrim(r.need_payload->>'title'), ''),
          r.category_slug
        ),
        'service_slug', r.category_slug,
        'service_name', c.name,
        'visit_at', b.visit_scheduled_at,
        'visit_change_by', (select vc.proposed_by_role from public.booking_visit_changes vc where vc.booking_id = b.id and vc.status = 'requested' limit 1)
      ) as item
    from public.bookings b
    join public.missions m on m.id = b.mission_id
    join public.requests r on r.id = m.request_id
    left join public.categories c on c.slug = r.category_slug
    where b.vendor_user_id = v_uid

    union all

    select
      coalesce(ib.scheduled_at, ib.created_at) as sort_at,
      jsonb_build_object(
        'id', ib.id,
        'kind', 'inspection',
        'mission_id', null,
        'offer_id', null,
        'request_id', ib.request_id,
        'status', ib.state,
        'total_minor', ib.fee_minor,
        'currency', ib.currency,
        'buyer_user_id', ib.buyer_user_id,
        'scheduled_at', ib.scheduled_at,
        'started_at', null,
        'completed_at', case when ib.state in ('COMPLETED', 'WARRANTY', 'CLOSED') then ib.updated_at else null end,
        'buyer_confirmed_at', null,
        'slot_label', ib.quote->>'slotLabel',
        -- The vendor must be told the code by the buyer, so it is never sent to the vendor.
        'check_in_code', null,
        'created_at', ib.created_at,
        'summary', coalesce(
          nullif(btrim(r.need_payload->>'summary'), ''),
          nullif(btrim(r.need_payload->>'title'), ''),
          'Inspection · ' || ib.service_slug
        ),
        'service_slug', r.category_slug,
        'service_name', c.name,
        'visit_at', bk.visit_scheduled_at,
        'visit_change_by', (select vc.proposed_by_role from public.booking_visit_changes vc where vc.booking_id = bk.id and vc.status = 'requested' limit 1)
      ) as item
    from public.inspection_bookings ib
    join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
    left join public.requests r on r.id = ib.request_id
    left join public.categories c on c.slug = r.category_slug
    left join public.bookings bk on bk.inspection_booking_id = ib.id
    where vp.user_id = v_uid
  ) s;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;
