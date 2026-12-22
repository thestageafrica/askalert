-- Read-only. Push event deliveries of the last 24 hours: counts by event key, status and reason. No ids, no text.
select event_key, status, coalesce(reason, 'none') as reason, count(*)::int as deliveries
  from public.push_event_deliveries
 where created_at >= now() - interval '24 hours'
 group by event_key, status, coalesce(reason, 'none')
 order by event_key, status, reason;
