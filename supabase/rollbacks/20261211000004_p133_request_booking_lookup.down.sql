drop function if exists public.get_request_booking_id(uuid);
drop function if exists public.get_booking_vendor_card(uuid);
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime drop table public.booking_events; exception when others then null; end;
    -- bookings may have been published before this migration; leave it.
  end if;
end;
$$;
