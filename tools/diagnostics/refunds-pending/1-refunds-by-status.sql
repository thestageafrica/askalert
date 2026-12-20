-- READ-ONLY. Counts, statuses and ages only; nothing is changed, scheduled or run.
-- 1. Refund rows (public.refunds) by status. The refund-payment function's scheduled pass only looks at 'processing'.
select r.status,
       count(*)          as refunds,
       min(r.created_at) as oldest,
       max(r.created_at) as newest,
       round((extract(epoch from (now() - min(r.created_at))) / 3600.0)::numeric, 1) as oldest_age_hours
  from public.refunds r
 group by r.status
 order by r.status;
