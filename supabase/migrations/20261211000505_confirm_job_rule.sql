-- "Confirm job done" has one rule, and it lives here. The home card, the bookings page, the request page, the booking panel, WhatsApp and
-- the notice all read it. Before this each screen had its own copy, and the list they read never held the confirmed time
-- (docs/WINDOW_AND_CONFIRM_AUDIT.md). No money, payout or staged part is changed here.
-- Down: supabase/rollbacks/20261211000505_confirm_job_rule.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('505', p_sig, p_pairs);
$$;

-- The rule. True only when the vendor has said the job is done and the buyer has not answered yet.
create function public.booking_can_confirm(p_booking_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.bookings b
     where b.id = p_booking_id
       -- Not before the job is paid, and not after it is finished, cancelled, expired or in dispute.
       and b.current_stage = 'service'
       and b.status in ('paid', 'completed')
       -- 'completed_by' is how the older vendor button says the same thing.
       and (b.vendor_marked_done_at is not null or b.completed_by = 'vendor')
       and b.buyer_confirmed_at is null
       and not exists (select 1 from public.claims c where c.booking_id = b.id and c.status in ('open', 'under_review'))
       and not exists (select 1 from public.payments p where p.booking_id = b.id and p.purpose <> 'inspection_fee' and p.status = 'refunded')
       -- The part sent at the start of a two-part job is not the end of the job.
       and not exists (select 1 from public.payouts o where o.booking_id = b.id and o.status in ('processing', 'paid')
                         and o.stage is distinct from 'inspection_fee' and o.stage_trigger is distinct from 'start'));
$$;
revoke all on function public.booking_can_confirm(uuid) from public, anon, authenticated;

-- The panel and WhatsApp.
select pg_temp.patch('public.get_booking_plan_base(uuid)', array[
  $a$when v_booking.vendor_marked_done_at is not null then
        case v_caller_role$a$,
  $b$when case when v_caller_role = 'buyer' then public.booking_can_confirm(v_booking.id) else v_booking.vendor_marked_done_at is not null end then
        case v_caller_role$b$]);

-- The home page and the bookings page: the times they never had, and the answer to the rule.
select pg_temp.patch('public.buyer_list_requests_base()', array[
  $a$'total_minor', b.total_minor,$a$,
  $b$'total_minor', b.total_minor,
              'scheduled_at', b.scheduled_at,
              'started_at', b.started_at,
              'completed_at', b.completed_at,
              'buyer_confirmed_at', b.buyer_confirmed_at,
              'slot_label', b.slot_label,
              'state_version', b.state_version,
              'can_confirm', public.booking_can_confirm(b.id),$b$]);
select pg_temp.patch('public.buyer_get_request_base(uuid)', array[
  $a$'buyer_confirmed_at', b.buyer_confirmed_at,$a$,
  $b$'buyer_confirmed_at', b.buyer_confirmed_at,
        'state_version', b.state_version,
        'can_confirm', public.booking_can_confirm(b.id),$b$]);

-- The older confirm button. It accepted a job that was only paid, and then showed it as Completed while the vendor was still working.
select pg_temp.patch('public.buyer_confirm_job_done(uuid)', array[
  $a$    raise exception 'booking_not_paid' using errcode = '22023';
  end if;$a$,
  $b$    raise exception 'booking_not_paid' using errcode = '22023';
  end if;
  if not public.booking_can_confirm(p_booking_id) then
    raise exception 'not_ready_to_confirm' using errcode = '22023';
  end if;$b$]);

-- Finishing a job stores the confirmed time, whichever way it was finished: by the buyer, or by itself after the waiting time.
create or replace function public.bookings_stamp_completed_at()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.current_stage = 'done' then
    new.completed_at := coalesce(new.completed_at, timezone('utc', now()));
    if old.current_stage = 'service' then
      new.buyer_confirmed_at := coalesce(new.buyer_confirmed_at, timezone('utc', now()));
    end if;
  end if;
  return new;
end;
$$;

-- "Is the job done?" stops asking once there is nothing left to answer.
create function public.booking_close_confirm_notice()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.notifications
     set title = 'Nothing left to confirm', body = 'This job is no longer waiting for your answer. Open the booking to see where it stands.',
         read_at = coalesce(read_at, timezone('utc', now()))
   where user_id = new.buyer_user_id::text and event_type = 'booking_vendor_marked_done' and data ->> 'booking_id' = new.id::text;
  return null;
exception when others then
  perform public.ops_alert('booking_close_confirm_notice', sqlstate);
  return null;
end;
$$;
revoke all on function public.booking_close_confirm_notice() from public, anon, authenticated;
create trigger zz_booking_close_confirm_notice after update of current_stage on public.bookings
  for each row when (old.current_stage = 'service' and new.current_stage is distinct from 'service') execute function public.booking_close_confirm_notice();

-- Data. Jobs that were confirmed, but whose time was never stored: it is read from the booking's own record of the step, never guessed.
-- Only this one time is written. A trigger also stamps updated_at.
update public.bookings b set buyer_confirmed_at = e.at
  from (select booking_id, min(created_at) as at from public.booking_events where event_key in ('job_confirmed_done', 'job_auto_confirmed') group by booking_id) e
 where e.booking_id = b.id and b.current_stage = 'done' and b.buyer_confirmed_at is null;
update public.notifications n
   set title = 'Nothing left to confirm', body = 'This job is no longer waiting for your answer. Open the booking to see where it stands.', read_at = coalesce(n.read_at, timezone('utc', now()))
  from public.bookings b
 where n.event_type = 'booking_vendor_marked_done' and n.data ->> 'booking_id' = b.id::text and b.current_stage <> 'service';

notify pgrst, 'reload schema';
