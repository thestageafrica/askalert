-- A request that ran out of time (EXPIRED) could still have a quote chosen on it, in the app and on WhatsApp: only booked, finished,
-- closed and cancelled requests were refused. Every way of choosing (the app, checkout and WhatsApp) goes through these two functions.
-- An ended request now answers 'request_ended', before anything is written. Nothing about money changes.
-- Down: supabase/rollbacks/20261211000523_ended_request_no_accept.down.sql

select public.migration_patch('523', 'public.buyer_accept_quote_as_pre109(uuid, uuid, text)', array[
  $a$  if exists (select 1 from public.request_vendor_exclusions x$a$,
  $b$  if v_req.lifecycle in ('EXPIRED', 'CANCELLED', 'CLOSED') then
    raise exception 'request_ended' using errcode = '22023';
  end if;

  if exists (select 1 from public.request_vendor_exclusions x$b$]);

select public.migration_patch('523', 'public.service_buyer_accept_quote_choice(uuid, integer, uuid, uuid, bigint)', array[
  $a$'COMPLETED', 'CLOSED', 'CANCELLED') then 'request_closed'$a$,
  $b$'COMPLETED', 'CLOSED', 'CANCELLED', 'EXPIRED') then 'request_closed'$b$]);
