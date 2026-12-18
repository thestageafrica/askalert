-- A chat held for the team ("human", "agent", "support") ends on its own after 12 hours without desk activity.
-- Desk activity is the hold itself and any reply a team member sent on the thread.
-- Down: supabase/rollbacks/20261211000092_human_hold_expiry.down.sql
create or replace function public.whatsapp_expire_human_hold(p_thread_id uuid, p_hours integer default 12)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_held timestamptz;
  v_fallback timestamptz;
  v_reply timestamptz;
  v_last timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select t.human_controlled_at, t.updated_at into v_held, v_fallback
    from public.threads t where t.id = p_thread_id and t.human_controlled;
  if not found then
    return false;
  end if;
  select max(m.created_at) into v_reply
    from public.messages m where m.thread_id = p_thread_id and m.author_admin_id is not null;
  v_last := greatest(coalesce(v_held, v_fallback), coalesce(v_reply, coalesce(v_held, v_fallback)));
  if v_last > timezone('utc', now()) - make_interval(hours => greatest(p_hours, 1)) then
    return false;
  end if;
  update public.threads
     set human_controlled = false,
         human_controlled_at = null,
         human_controlled_by = null,
         desk_status = 'bot_active',
         needs_reply = false,
         updated_at = timezone('utc', now())
   where id = p_thread_id;
  return true;
end;
$$;
revoke all on function public.whatsapp_expire_human_hold(uuid, integer) from public, anon, authenticated;
grant execute on function public.whatsapp_expire_human_hold(uuid, integer) to service_role;
