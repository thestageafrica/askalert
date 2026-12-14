-- A booking finished through the stage plan never got a completion date, so nothing could tell how
-- long ago a job ended. Stamp it when the stage becomes done, and fill in the ones already done.

create or replace function public.bookings_stamp_completed_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.current_stage = 'done' and new.completed_at is null then
    new.completed_at := timezone('utc', now());
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_stamp_completed_at on public.bookings;
create trigger bookings_stamp_completed_at
  before update of current_stage on public.bookings
  for each row execute function public.bookings_stamp_completed_at();

update public.bookings
   set completed_at = coalesce(nullif(stage_timestamps->>'done', '')::timestamptz, updated_at)
 where current_stage = 'done' and completed_at is null;
