-- =============================================================================
-- R4: booking screens for the vendor and the admin.
--  * vendor_list_bookings also returns the stage, the next action, and what is paid out and owed.
--  * admin_list_bookings and admin_get_booking: a read-only bookings view for admins.
--    No names, phone numbers or message text are returned.
-- Down: supabase/rollbacks/20261211000011_booking_screens.down.sql
-- =============================================================================

create or replace function public.booking_next_action_key(p_booking_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.get_booking_plan(p_booking_id) -> 'next_action' ->> 'key';
exception when others then
  return null;
end;
$$;
revoke all on function public.booking_next_action_key(uuid) from public, anon, authenticated;

create or replace function public.vendor_list_bookings()
returns jsonb
language plpgsql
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
        'visit_change_by', (select vc.proposed_by_role from public.booking_visit_changes vc where vc.booking_id = b.id and vc.status = 'requested' limit 1),
        'current_stage', b.current_stage,
        'next_action_key', public.booking_next_action_key(b.id),
        'paid_out_minor', coalesce((select sum(po.amount_minor) from public.payouts po where po.booking_id = b.id and po.status = 'paid'), 0),
        'owed_minor', coalesce((select sum(po.amount_minor) from public.payouts po where po.booking_id = b.id and po.status in ('pending', 'processing')), 0)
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
        'visit_change_by', (select vc.proposed_by_role from public.booking_visit_changes vc where vc.booking_id = bk.id and vc.status = 'requested' limit 1),
        'current_stage', bk.current_stage,
        'next_action_key', public.booking_next_action_key(bk.id),
        'paid_out_minor', coalesce((select sum(po.amount_minor) from public.payouts po where po.booking_id = bk.id and po.status = 'paid'), 0),
        'owed_minor', coalesce((select sum(po.amount_minor) from public.payouts po where po.booking_id = bk.id and po.status in ('pending', 'processing')), 0)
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

create or replace function public.admin_list_bookings(
  p_stage  text default null,
  p_search text default null,
  p_from   date default null,
  p_to     date default null,
  p_limit  integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows  jsonb;
  v_total integer;
  v_q     text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_total
    from public.bookings b
    join public.missions m on m.id = b.mission_id
    join public.requests r on r.id = m.request_id
   where (p_stage is null or b.current_stage = p_stage)
     and (p_from is null or b.created_at >= p_from)
     and (p_to is null or b.created_at < p_to + 1)
     and (v_q is null or b.id::text like lower(v_q) || '%' or r.category_slug ilike '%' || v_q || '%');

  select coalesce(jsonb_agg(x order by (x->>'created_at') desc), '[]'::jsonb)
    into v_rows
    from (
      select jsonb_build_object(
        'id', b.id,
        'current_stage', b.current_stage,
        'state_version', b.state_version,
        'category_slug', r.category_slug,
        'category_name', c.name,
        'total_minor', b.total_minor,
        'currency', b.currency,
        'visit_scheduled_at', b.visit_scheduled_at,
        'visit_change_count', b.visit_change_count,
        'noshow_outcome', b.noshow_outcome,
        'noshow_review_until', b.noshow_review_until,
        'disputed', b.current_stage = 'disputed',
        'payouts_pending', (select count(*) from public.payouts po where po.booking_id = b.id and po.status = 'pending'),
        'payouts_frozen', exists (select 1 from public.payouts po where po.booking_id = b.id and po.frozen),
        'created_at', b.created_at
      ) as x
        from public.bookings b
        join public.missions m on m.id = b.mission_id
        join public.requests r on r.id = m.request_id
        left join public.categories c on c.slug = r.category_slug
       where (p_stage is null or b.current_stage = p_stage)
         and (p_from is null or b.created_at >= p_from)
         and (p_to is null or b.created_at < p_to + 1)
         and (v_q is null or b.id::text like lower(v_q) || '%' or r.category_slug ilike '%' || v_q || '%')
       order by b.created_at desc
       limit greatest(1, least(coalesce(p_limit, 50), 200))
       offset greatest(0, coalesce(p_offset, 0))
    ) s;

  return jsonb_build_object('rows', v_rows, 'total', v_total);
end;
$$;
revoke all on function public.admin_list_bookings(text, text, date, date, integer, integer) from public, anon;
grant execute on function public.admin_list_bookings(text, text, date, date, integer, integer) to authenticated;

create or replace function public.admin_get_booking(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
  v_cat text;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  select r.category_slug into v_cat
    from public.missions m join public.requests r on r.id = m.request_id where m.id = b.mission_id;

  return jsonb_build_object(
    'booking', jsonb_build_object(
      'id', b.id, 'current_stage', b.current_stage, 'state_version', b.state_version,
      'category_slug', v_cat, 'total_minor', b.total_minor, 'currency', b.currency,
      'visit_scheduled_at', b.visit_scheduled_at, 'visit_change_count', b.visit_change_count,
      'arrived_at', b.arrived_at, 'arrival_proof', b.arrival_proof, 'buyer_ready_at', b.buyer_ready_at,
      'noshow_outcome', b.noshow_outcome, 'noshow_decided_at', b.noshow_decided_at,
      'noshow_review_until', b.noshow_review_until, 'noshow_review_note', b.noshow_review_note,
      'created_at', b.created_at
    ),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object('event_key', e.event_key, 'actor_role', e.actor_role,
                                          'amount_minor', e.amount_minor, 'at', e.created_at) order by e.created_at)
        from public.booking_events e where e.booking_id = b.id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'purpose', p.purpose, 'amount_minor', p.amount_minor,
                                          'status', p.status, 'at', p.created_at) order by p.created_at)
        from public.payments p
       where p.booking_id = b.id
          or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id)), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(jsonb_build_object('id', po.id, 'stage', po.stage, 'amount_minor', po.amount_minor,
                                          'status', po.status, 'eligible_at', po.eligible_at, 'frozen', po.frozen) order by po.created_at)
        from public.payouts po where po.booking_id = b.id), '[]'::jsonb),
    'refunds', coalesce((
      select jsonb_agg(jsonb_build_object('id', rf.id, 'amount_minor', rf.amount_minor, 'kind', rf.kind,
                                          'status', rf.status, 'reason_code', rf.reason_code, 'at', rf.created_at) order by rf.created_at)
        from public.refunds rf join public.payments p on p.id = rf.payment_id
       where p.booking_id = b.id
          or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id)), '[]'::jsonb),
    'ledger', coalesce((
      select jsonb_agg(jsonb_build_object('account', l.account, 'direction', l.direction,
                                          'amount_minor', l.amount_minor, 'at', l.created_at) order by l.created_at)
        from public.ledger_entries l where l.booking_id = b.id), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_get_booking(uuid) from public, anon;
grant execute on function public.admin_get_booking(uuid) to authenticated;
