-- READ-ONLY. Did the function answer? pg_net keeps recent responses: status code, time and error text only, never the body.
select r.created, r.status_code, r.timed_out, left(coalesce(r.error_msg, ''), 80) as error
  from net._http_response r
 order by r.created desc
 limit 30;
