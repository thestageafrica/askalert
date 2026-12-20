-- READ-ONLY. Counts, statuses and ages only; nothing is changed, scheduled or run.
-- 3. Requests waiting for an admin decision (public.refund_requests), by status and age.
select q.status,
       count(*) as requests,
       count(*) filter (where q.due_at < now()) as past_due,
       count(*) filter (where q.escalated_at is not null) as escalated,
       round((extract(epoch from (now() - min(q.requested_at))) / 3600.0)::numeric, 1) as oldest_age_hours
  from public.refund_requests q
 group by q.status
 order by q.status;
