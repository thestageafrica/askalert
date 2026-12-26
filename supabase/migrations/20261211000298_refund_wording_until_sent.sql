-- =============================================================================
-- A buyer is not told a refund was made before it has been sent. The reason on a
-- booking closed after a visit case is written when the refund is only approved.
-- Down: supabase/rollbacks/20261211000298_refund_wording_until_sent.down.sql
-- =============================================================================

do $$
declare
  v_sql text := pg_get_functiondef('public.booking_close_info(uuid)'::regprocedure);
begin
  if position('and refunded the inspection fee.' in v_sql) = 0 or position('and refunded part of the inspection fee.' in v_sql) = 0 then
    raise exception 'close_reason_patch_failed';
  end if;
  v_sql := replace(v_sql, 'and refunded the inspection fee.', 'and approved a refund of the inspection fee.');
  v_sql := replace(v_sql, 'and refunded part of the inspection fee.', 'and approved a refund of part of the inspection fee.');
  execute v_sql;
end $$;
