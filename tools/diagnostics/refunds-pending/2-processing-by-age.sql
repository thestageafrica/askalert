-- READ-ONLY. Counts, statuses and ages only; nothing is changed, scheduled or run.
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
