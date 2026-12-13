-- The booking screens look a booking up by request id, but stored notification links (and new ones
-- since migration 32) carry the booking id, so the vendor page opened empty. The lookup now accepts
-- either id, for the same people as before. That repairs links already stored without rewriting them.
-- get_booking_plan also says when the job price is due, so the buyer's waiting card can show it.
-- Down: supabase/rollbacks/20261211000033_booking_page_by_either_id.down.sql

alter function public.get_request_booking_id(uuid) rename to get_request_booking_id_by_request;
revoke all on function public.get_request_booking_id_by_request(uuid) from public, anon, authenticated;
grant execute on function public.get_request_booking_id_by_request(uuid) to service_role;

create or replace function public.get_request_booking_id(p_request_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  -- Signed-out callers are refused inside.
  v_id := public.get_request_booking_id_by_request(p_request_id);
  if v_id is null then
    select b.id into v_id
      from public.bookings b
     where b.id = p_request_id
       and (b.buyer_user_id = auth.uid() or b.vendor_user_id = auth.uid() or public.is_admin()
            or exists (select 1 from public.vendor_profiles vp
                        where vp.id = b.vendor_profile_id and vp.user_id = auth.uid()));
  end if;
  return v_id;
end;
$$;
revoke all on function public.get_request_booking_id(uuid) from public, anon;
grant execute on function public.get_request_booking_id(uuid) to authenticated, service_role;

alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre33;
revoke all on function public.get_booking_plan_pre33(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre33(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan jsonb := public.get_booking_plan_pre33(p_booking_id);
  v_due  timestamptz;
begin
  select (b.stage_timestamps->>'job_price')::timestamptz + make_interval(days => s.no_job_price_days)
    into v_due
    from public.bookings b cross join public.booking_policy_settings s
   where b.id = p_booking_id and s.id = 'default'
     and b.current_stage = 'job_price' and b.job_price_minor is null;
  return v_plan || jsonb_build_object('job_price_due_at', v_due);
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;
