-- READ-ONLY. Flutterwave jobs still waiting in the queue: a count and the highest delivery count.
select 'queued_flutterwave_jobs' as part, count(*) as waiting, max(read_ct) as most_deliveries
  from pgmq.q_askalert_jobs where message->>'source' = 'flutterwave';
