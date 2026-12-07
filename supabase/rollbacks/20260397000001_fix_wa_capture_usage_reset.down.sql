-- Rollback Prompt 97 capture/usage-reset fix. Restores prior admin reset body;
-- buyer_fanout_milestone and get_plan_state_for_user should be restored from
-- 20260395000001 / dropped respectively if a full rollback is required.

drop function if exists public.get_plan_state_for_user(uuid, text);

create or replace function public.admin_reset_buyer_request_usage(
  p_user_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  delete from public.usage_events u
   where u.user_id = p_user_id
     and u.type = 'request'
     and u.created_at >= date_trunc('month', timezone('utc', now()));

  get diagnostics v_deleted = row_count;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'admin_reset_buyer_request_usage',
    'usage_events',
    p_user_id,
    jsonb_build_object('deleted', v_deleted, 'reason', left(trim(p_reason), 500))
  );

  return jsonb_build_object('ok', true, 'deleted', v_deleted);
end;
$$;

revoke all on function public.admin_reset_buyer_request_usage(uuid, text) from public, anon;
grant execute on function public.admin_reset_buyer_request_usage(uuid, text) to authenticated;
