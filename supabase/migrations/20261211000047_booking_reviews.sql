-- The buyer's rating shows on the booking for both sides, and the vendor is told about it.

alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre47;
revoke all on function public.get_booking_plan_pre47(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre47(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Raises for anyone who is not a party to the booking, before anything below is read.
  v_plan   jsonb := public.get_booking_plan_pre47(p_booking_id);
  v_review jsonb;
begin
  select jsonb_build_object('rating', rv.rating, 'comment', rv.comment, 'created_at', rv.created_at)
    into v_review
    from public.bookings b
    join public.reviews rv
      on rv.booking_id = b.id or rv.inspection_booking_id = b.inspection_booking_id
   where b.id = p_booking_id
   order by rv.created_at desc
   limit 1;

  if v_review is null then
    return v_plan;
  end if;
  -- Rated once: there is nothing left for the buyer to do.
  if v_plan->'next_action'->>'key' = 'rate_vendor' then
    v_plan := v_plan || jsonb_build_object('next_action', null);
  end if;
  return v_plan || jsonb_build_object('review', v_review);
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('review_received', null, 'New rating from a buyer', 'A buyer rated you {{rating}} out of 5. Open the booking to read it.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

create or replace function public.reviews_notify_vendor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user    uuid;
  v_request uuid;
begin
  select vp.user_id into v_user from public.vendor_profiles vp where vp.id = new.vendor_profile_id;
  if v_user is null then
    return new;
  end if;

  select coalesce(
           (select m.request_id from public.bookings b join public.missions m on m.id = b.mission_id where b.id = new.booking_id),
           (select ib.request_id from public.inspection_bookings ib where ib.id = new.inspection_booking_id)
         )
    into v_request;

  perform public.notify(
    v_user::text, 'vendor', 'review_received',
    jsonb_build_object('rating', new.rating),
    case when v_request is null then null else '/vendor/bookings/detail/?id=' || v_request::text end,
    'review_received:' || new.id::text,
    new.booking_id::text, null
  );
  return new;
end;
$$;

drop trigger if exists reviews_notify_vendor on public.reviews;
create trigger reviews_notify_vendor
  after insert on public.reviews
  for each row execute function public.reviews_notify_vendor();
