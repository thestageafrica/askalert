do $$
declare
  v_sql text := pg_get_functiondef('public.booking_close_info(uuid)'::regprocedure);
begin
  v_sql := replace(v_sql, 'and approved a refund of the inspection fee.', 'and refunded the inspection fee.');
  v_sql := replace(v_sql, 'and approved a refund of part of the inspection fee.', 'and refunded part of the inspection fee.');
  execute v_sql;
end $$;
