-- "Check status" on a refund: Flutterwave's word "successful" is read as paid out, like its "completed-..." words.
-- STATUS ONLY: no amount, fee, refund rule, ledger function, switch or timer changes here.
-- Flutterwave's list of refunds documents "successful, failed and completed"; its refund page documents the "completed-..." words.
-- A plain "completed" keeps its meaning: accepted, not paid out yet (in test mode it is the last word, migration 545).
-- Down: supabase/rollbacks/20261211000556_refund_status_words.down.sql

select public.migration_patch('556', 'public.refund_status_is_paid(text)', array[
  $o$'completed-preauth')$o$, $n$'completed-preauth', 'successful')$n$]);

-- What Flutterwave's own message said about one refund, when its "get a refund" answer is "Not Found".
-- Only messages that passed the webhook secret are in webhook_events. One counts only when the refund number, our full
-- reference and the amount are all the same. A finished or failed word wins over an older "processing" that came late.
create function public.service_refund_saved_message(p_attempt_id uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select m.status from (
    select lower(w.body->>'status') as status, w.received_at
      from public.refund_attempts a,
           lateral (select case when jsonb_typeof(e.payload->'data') = 'object' then e.payload->'data' else e.payload end as body, e.received_at
                      from public.webhook_events e
                     where e.source = 'flutterwave' and e.received_at >= a.created_at - interval '5 minutes'
                       and coalesce(e.payload->>'id', e.payload#>>'{data,id}') = a.provider_refund_id) w
     where a.id = p_attempt_id and a.method = 'provider' and a.provider_refund_id is not null
       and coalesce(w.body->>'comments', w.body->>'comment') = a.reference
       and case when coalesce(w.body->>'AmountRefunded', w.body->>'amount_refunded') ~ '^[0-9]{1,9}([.][0-9]{1,2})?$'
                then coalesce(w.body->>'AmountRefunded', w.body->>'amount_refunded')::numeric * 100 = a.amount_minor else false end
  ) m
  where m.status ~ '^[a-z-]{1,40}$'
  order by (public.refund_status_is_paid(m.status) or m.status = 'failed') desc, m.received_at desc
  limit 1;
$$;
revoke all on function public.service_refund_saved_message(uuid) from public, anon, authenticated;
grant execute on function public.service_refund_saved_message(uuid) to service_role;

notify pgrst, 'reload schema';
