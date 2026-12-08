-- Rollback for 20260406000007_fix_notify_unique_vendor_guard_p120r.sql
-- Restores the 6-arg notify() compat overload and removes vendor guards.

-- Restore the 6-arg backward-compat overload (points at the 8-arg version).
create or replace function public.notify(
  p_user_id    text,
  p_mode       text,
  p_event_key  text,
  p_params     jsonb  default '{}'::jsonb,
  p_deep_link  text   default null,
  p_dedupe_key text   default null
)
returns uuid
language sql
security definer
set search_path = public
as $$
  select public.notify(p_user_id, p_mode, p_event_key, p_params, p_deep_link, p_dedupe_key, null, null);
$$;

revoke all on function public.notify(text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.notify(text, text, text, jsonb, text, text) to service_role, authenticated;

drop function if exists public.admin_get_vendor_state(uuid);
drop function if exists public.assert_vendor_active(uuid, text);

-- Revert admin RPCs to versions without vendor guard (re-apply from p120n as needed).
-- In practice, re-run supabase db push from the previous migration set.
