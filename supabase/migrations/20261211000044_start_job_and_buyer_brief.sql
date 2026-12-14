-- Start job, and what the buyer told us.
--
-- 1. Start job now writes a booking timeline line, tells the screens when the job started and
--    finished, and offers the button only once. Pressing it again changes nothing.
-- 2. The vendor's lead shows what the buyer wrote and when they would like an inspection.
--    It no longer carries the buyer's structured request, which held the private venue text.

-- ---------------------------------------------------------------------------
-- Start job
-- ---------------------------------------------------------------------------

alter function public.vendor_start_booking(uuid) rename to vendor_start_booking_pre44;
revoke all on function public.vendor_start_booking_pre44(uuid) from public, anon, authenticated;
grant execute on function public.vendor_start_booking_pre44(uuid) to service_role;

create or replace function public.vendor_start_booking(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b        public.bookings;
  v_result jsonb;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  -- A second press (old screen, double tap) sends no second message to the buyer.
  if found and b.vendor_user_id = auth.uid() and b.started_at is not null then
    return jsonb_build_object('booking_id', b.id, 'started_at', b.started_at,
                              'status', b.status::text, 'already_started', true);
  end if;
  v_result := public.vendor_start_booking_pre44(p_booking_id);
  perform public.booking_write_event(p_booking_id, 'job_started', 'vendor', null, '{}',
                                     'job_started:' || p_booking_id::text);
  return v_result;
end;
$$;
revoke all on function public.vendor_start_booking(uuid) from public, anon;
grant execute on function public.vendor_start_booking(uuid) to authenticated, service_role;

-- Jobs started before this migration get their timeline line at the time they started.
insert into public.booking_events (booking_id, event_key, actor_role, meta, idempotency_key, created_at)
select b.id, 'job_started', 'vendor', '{}'::jsonb, 'job_started:' || b.id::text, b.started_at
  from public.bookings b
 where b.started_at is not null
   and not exists (select 1 from public.booking_events e where e.booking_id = b.id and e.event_key = 'job_started');

alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre44;
revoke all on function public.get_booking_plan_pre44(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre44(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan   jsonb := public.get_booking_plan_pre44(p_booking_id);
  b        public.bookings;
  v_action jsonb;
begin
  select * into b from public.bookings where id = p_booking_id;
  v_action := v_plan->'next_action';
  if b.started_at is not null and jsonb_typeof(v_action) = 'object' and v_action ? 'secondary' then
    v_action := v_action || jsonb_build_object('secondary', coalesce((
      select jsonb_agg(x) from jsonb_array_elements(v_action->'secondary') x
       where x->>'key' <> 'start_job'), '[]'::jsonb));
    v_plan := v_plan || jsonb_build_object('next_action', v_action);
  end if;
  return v_plan || jsonb_build_object(
    'job_started_at', b.started_at,
    'job_finished_at', case when b.started_at is null then null
                            else coalesce(b.vendor_marked_done_at, b.completed_at) end);
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- What the buyer told us, on the vendor's lead
-- ---------------------------------------------------------------------------

alter function public.vendor_get_lead(uuid) rename to vendor_get_lead_pre44;
revoke all on function public.vendor_get_lead_pre44(uuid) from public, anon, authenticated;
grant execute on function public.vendor_get_lead_pre44(uuid) to service_role;

create or replace function public.vendor_get_lead(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row        jsonb := public.vendor_get_lead_pre44(p_lead_id);
  v_structured jsonb;
  v_attr       jsonb;
  v_brief      jsonb;
begin
  select coalesce(r.need_payload->'structured', '{}'::jsonb) into v_structured
    from public.requests r where r.id = nullif(v_row->>'request_id', '')::uuid;
  v_attr := coalesce(v_structured->'attributes', '{}'::jsonb);

  v_brief := jsonb_strip_nulls(jsonb_build_object(
    'problem', left(public.mask_contact_text(nullif(btrim(v_attr->>'problem'), '')), 500),
    'inspection_requested', case v_attr->>'inspection_requested' when 'true' then true when 'false' then false end,
    'inspection_date', substring(v_attr->>'inspection_date' from '^\d{4}-\d{2}-\d{2}$'),
    'inspection_time', substring(v_attr->>'inspection_time' from '^\d{2}:\d{2}$'),
    -- Requests sent before the date and time boxes had one free-text box.
    'preferred_slots', left(public.mask_contact_text(nullif(btrim(v_attr->>'preferred_slots'), '')), 200),
    'job_date', substring(v_structured->>'startDate' from '^\d{4}-\d{2}-\d{2}$'),
    'job_time', substring(v_structured->>'startTime' from '^\d{2}:\d{2}$')
  ));

  if jsonb_typeof(v_row->'request'->'need_payload') = 'object' then
    v_row := jsonb_set(v_row, '{request,need_payload}',
      (v_row->'request'->'need_payload') - 'structured' - 'answers' - 'venueText');
  end if;
  return v_row || jsonb_build_object('buyer_brief', v_brief);
end;
$$;
revoke all on function public.vendor_get_lead(uuid) from public, anon;
grant execute on function public.vendor_get_lead(uuid) to authenticated, service_role;
