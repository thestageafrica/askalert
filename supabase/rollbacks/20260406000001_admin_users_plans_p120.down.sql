-- Rollback for 20260406000001_admin_users_plans_p120.sql
-- Removes the new admin plan/usage/credits functions and
-- restores get_plan_state_for_user to service_role only.

drop function if exists public.admin_grant_plan(uuid, text, text, integer, text);
drop function if exists public.admin_revoke_plan(uuid, text, text);
drop function if exists public.admin_grant_credits(uuid, text, integer, text);
drop function if exists public.admin_revoke_credits(uuid, text, integer, text);
drop function if exists public.admin_reset_usage(uuid, text, text[], text);

-- Restore admin_reset_buyer_request_usage to its standalone form (from p97 migration).
-- The thin wrapper above already re-creates it; dropping admin_reset_usage removes it.
-- Re-create the original from 20260397000001_fix_wa_capture_usage_reset.sql:
create or replace function public.admin_reset_buyer_request_usage(
  p_user_id uuid,
  p_reason  text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int := 0;
  v_wa_reset int := 0;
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
     and coalesce(u.mode, 'buyer') = 'buyer'
     and u.created_at >= date_trunc('month', timezone('utc', now()));

  get diagnostics v_deleted = row_count;

  update public.whatsapp_identities wi
     set free_requests_used = 0
   where wi.user_id = p_user_id
     and coalesce(wi.free_requests_used, 0) > 0;
  get diagnostics v_wa_reset = row_count;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'admin_reset_buyer_request_usage',
    'usage_events',
    p_user_id,
    jsonb_build_object(
      'deleted', v_deleted,
      'whatsapp_free_reset', v_wa_reset,
      'reason', left(trim(p_reason), 500)
    )
  );

  return jsonb_build_object(
    'ok', true,
    'deleted', v_deleted,
    'whatsapp_free_reset', v_wa_reset
  );
end;
$$;

revoke all on function public.admin_reset_buyer_request_usage(uuid, text) from public, anon;
grant execute on function public.admin_reset_buyer_request_usage(uuid, text) to authenticated;

-- Restore get_plan_state_for_user to service_role-only access.
revoke execute on function public.get_plan_state_for_user(uuid, text) from authenticated;
grant execute on function public.get_plan_state_for_user(uuid, text) to service_role;
