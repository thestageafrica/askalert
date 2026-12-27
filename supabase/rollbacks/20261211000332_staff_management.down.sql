-- Undo 332. The older role function comes back as it was, so only super admins and operations should have the site.
drop function if exists public.staff_set_active(uuid, uuid, boolean);
drop function if exists public.staff_set_role(uuid, uuid, text);
drop function if exists public.staff_is_last_super(uuid);
drop function if exists public.staff_list(uuid);

create or replace function public.admin_set_user_role_status(
  p_user_id uuid,
  p_role    text,
  p_status  text,
  p_reason  text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_key text;
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Reason is required';
  end if;
  if p_status not in ('active', 'pending', 'suspended') then
    raise exception 'Invalid status';
  end if;

  update public.user_roles
     set status = p_status, updated_at = timezone('utc', now())
   where user_id = p_user_id and role = p_role;

  if not found then
    insert into public.user_roles (user_id, role, status)
    values (p_user_id, p_role, p_status);
  end if;

  perform public.admin_write_audit(
    'user.role_status', 'user_roles', p_user_id::text,
    jsonb_build_object('role', p_role, 'status', p_status, 'reason', p_reason)
  );

  -- Notify (event 6): mode derives from role
  v_event_key := case p_status
    when 'suspended' then 'admin.suspend_user'
    when 'active'    then 'admin.unsuspend_user'
    else null
  end;

  if v_event_key is not null then
    perform public.notify(
      p_user_id    := p_user_id::text,
      p_mode       := case when p_role = 'vendor' then 'vendor' else 'buyer' end,
      p_event_key  := v_event_key,
      p_params     := '{}'::jsonb,
      p_dedupe_key := v_event_key || ':' || p_user_id::text || ':' || p_role || ':' ||
                      to_char(timezone('utc', now()), 'YYYY-MM-DD-HH24')
    );
  end if;
end;
$$;
revoke all on function public.admin_set_user_role_status(uuid, text, text, text) from public, anon;
grant execute on function public.admin_set_user_role_status(uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';
