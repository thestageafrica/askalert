-- READ-ONLY. How many refunds are waiting and how old they are, so you can see what a refund job would pick up.
-- Counts, statuses and ages only: no payload, no amounts per person, no names. Refunds stay a manual admin review for the
-- pilot. Nothing here schedules or runs anything.

-- 1. Refund rows (public.refunds) by status. The refund-payment function's scheduled pass only looks at 'processing'.
select r.status,
       count(*)          as refunds,
       min(r.created_at) as oldest,
       max(r.created_at) as newest,
       round((extract(epoch from (now() - min(r.created_at))) / 3600.0)::numeric, 1) as oldest_age_hours
  from public.refunds r
 group by r.status
 order by r.status;

-- 2. What the scheduled pass would pick up right now: refunds in 'processing', by age band.
select case
         when r.updated_at > now() - interval '1 hour' then 'under 1 hour'
         when r.updated_at > now() - interval '1 day'  then '1 hour to 1 day'
         when r.updated_at > now() - interval '7 days' then '1 to 7 days'
         else 'older than 7 days'
       end as age_band,
       count(*) as refunds
  from public.refunds r
 where r.status = 'processing'
 group by 1
 order by 1;

-- 3. Requests waiting for an admin decision (public.refund_requests), by status and age.
select q.status,
       count(*) as requests,
       count(*) filter (where q.due_at < now()) as past_due,
       count(*) filter (where q.escalated_at is not null) as escalated,
       round((extract(epoch from (now() - min(q.requested_at))) / 3600.0)::numeric, 1) as oldest_age_hours
  from public.refund_requests q
 group by q.status
 order by q.status;
