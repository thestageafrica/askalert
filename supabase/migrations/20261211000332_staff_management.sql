-- The staff list and what a super admin can do to it: change a role, deactivate (which ends every session) and
-- reactivate. Nobody can change their own, and the last super admin cannot be changed or deactivated.

create or replace function public.staff_list(p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.staff_actor_check(p_actor);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', s.user_id, 'email', u.email, 'name', p.display_name, 'role', s.role, 'active', s.active,
             'two_factor', exists (select 1 from auth.mfa_factors f join public.mfa_approved_factors a on a.factor_id = f.id
                                    where f.user_id = s.user_id and f.status::text = 'verified'),
             'last_sign_in_at', u.last_sign_in_at, 'self', s.user_id = p_actor)
           order by s.active desc, lower(u.email))
      -- One line each: the strongest active role, or the strongest role where none is active.
      from (select distinct on (r.user_id) r.user_id, r.role, r.status = 'active' as active
              from public.user_roles r
             where r.role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly')
             order by r.user_id, (r.status = 'active') desc,
                      array_position(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'], r.role)) s
      join auth.users u on u.id = s.user_id
      left join public.profiles p on p.id = s.user_id), '[]'::jsonb);
end;
$$;

-- True when this person is the only active super admin.
create or replace function public.staff_is_last_super(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return exists (select 1 from public.user_roles where user_id = p_user_id and role = 'admin_super' and status = 'active')
     and not exists (select 1 from public.user_roles r where r.user_id <> p_user_id and r.role = 'admin_super' and r.status = 'active'
                        and not exists (select 1 from public.account_freezes z where z.user_id = r.user_id));
end;
$$;

create or replace function public.staff_set_role(p_actor uuid, p_user_id uuid, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text;
  v_status text;
begin
  -- One change at a time, so two super admins cannot remove each other at once.
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  perform public.staff_actor_check(p_actor);
  if p_user_id = p_actor then return jsonb_build_object('ok', false, 'reason', 'not_yourself'); end if;
  if p_role not in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly') then
    return jsonb_build_object('ok', false, 'reason', 'bad_role');
  end if;
  select role, status into v_old, v_status from public.user_roles
   where user_id = p_user_id and role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly')
   order by (status = 'active') desc, array_position(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'], role)
   limit 1;
  if v_old is null then return jsonb_build_object('ok', false, 'reason', 'not_staff'); end if;
  if p_role <> 'admin_super' and public.staff_is_last_super(p_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'last_super');
  end if;
  delete from public.user_roles where user_id = p_user_id and role like 'admin\_%' and role <> p_role;
  insert into public.user_roles (user_id, role, status) values (p_user_id, p_role, v_status)
  on conflict (user_id, role) do update set status = v_status, updated_at = timezone('utc', now());
  perform public.staff_audit(p_actor, 'staff.role_changed', 'user_roles', p_user_id, jsonb_build_object('from', v_old, 'to', p_role));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.staff_set_active(p_actor uuid, p_user_id uuid, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  perform public.staff_actor_check(p_actor);
  if p_user_id = p_actor then return jsonb_build_object('ok', false, 'reason', 'not_yourself'); end if;
  if not p_active and public.staff_is_last_super(p_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'last_super');
  end if;
  update public.user_roles set status = case when p_active then 'active' else 'suspended' end, updated_at = timezone('utc', now())
   where user_id = p_user_id and role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly');
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_staff'); end if;
  if not p_active then
    perform public.account_revoke_access(p_user_id);
  end if;
  perform public.staff_audit(p_actor, case when p_active then 'staff.reactivated' else 'staff.deactivated' end,
    'user_roles', p_user_id, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.staff_list(uuid), public.staff_is_last_super(uuid), public.staff_set_role(uuid, uuid, text),
  public.staff_set_active(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.staff_list(uuid), public.staff_is_last_super(uuid), public.staff_set_role(uuid, uuid, text),
  public.staff_set_active(uuid, uuid, boolean) to service_role;

-- This let any admin, read-only included, give anyone any admin role. Staff roles now change only through the
-- functions above; buyer and vendor status stays with super admins and operations, as the screens already show it.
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
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_role not in ('buyer', 'vendor') then
    raise exception 'Staff roles are changed on the Staff page' using errcode = '42501';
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
