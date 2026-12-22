-- Read-only. Bookings whose buyer was told "Job started" at payment: a job_started request event on the system channel while the
-- booking has no started_at. Statuses and counts only.
select b.status::text as booking_status, b.current_stage, count(*)::int as bookings
  from public.bookings b
  join public.missions m on m.id = b.mission_id
 where b.started_at is null
   and exists (select 1 from public.request_events e
                where e.request_id = m.request_id and e.kind = 'job_started' and e.channel = 'system')
 group by b.status::text, b.current_stage
 order by 1, 2;
