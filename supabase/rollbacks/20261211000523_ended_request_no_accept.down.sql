select public.migration_patch('523 down', 'public.service_buyer_accept_quote_choice(uuid, integer, uuid, uuid, bigint)', array[
  $a$'COMPLETED', 'CLOSED', 'CANCELLED', 'EXPIRED') then 'request_closed'$a$,
  $b$'COMPLETED', 'CLOSED', 'CANCELLED') then 'request_closed'$b$]);
select public.migration_patch('523 down', 'public.buyer_accept_quote_as_pre109(uuid, uuid, text)', array[
  $a$  if v_req.lifecycle in ('EXPIRED', 'CANCELLED', 'CLOSED') then
    raise exception 'request_ended' using errcode = '22023';
  end if;

$a$, '']);
