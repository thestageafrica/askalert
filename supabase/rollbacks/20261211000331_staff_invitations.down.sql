-- Undo 331: invitations are rows again, accepted by email on sign-in.
drop function if exists public.staff_invitation_accept(uuid, text);
drop function if exists public.staff_invitation_claim(text);
drop function if exists public.staff_invitation_peek(text);
drop function if exists public.staff_invitations(uuid);
drop function if exists public.staff_invitation_revoke(uuid, uuid);
drop function if exists public.staff_invitation_resend(uuid, uuid, text);
drop function if exists public.staff_invitation_create(uuid, text, text, text, text);
drop function if exists public.staff_user_id(text);
drop function if exists public.staff_invite_lifetime();
drop function if exists public.staff_audit(uuid, text, text, uuid, jsonb);
drop function if exists public.staff_actor_check(uuid);
drop function if exists public.staff_mask_email(text);
drop function if exists public.staff_email_problem(text);
drop table if exists public.admin_invitation_sends;
delete from public.app_settings where key = 'staff_invite_hours';

update public.admin_invitations set status = 'revoked' where status in ('expired', 'invalid');
drop index if exists public.admin_invitations_token_idx;
alter table public.admin_invitations drop constraint if exists admin_invitations_status_check;
alter table public.admin_invitations add constraint admin_invitations_status_check check (status in ('pending', 'accepted', 'revoked'));
alter table public.admin_invitations drop column if exists token_hash, drop column if exists expires_at;
drop policy if exists admin_invitations_service on public.admin_invitations;
-- The old browser write access to this table is not restored: it let any admin invite a super admin.
create policy admin_invitations_admin_all on public.admin_invitations
  for select to authenticated using (public.is_admin());
grant select on public.admin_invitations to authenticated;

create or replace function public.admin_invite_staff(
  p_email text,
  p_role text,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_caller_is_super boolean;
begin
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role = 'admin_super'
      and ur.status = 'active'
      and public.staff_session_ok()
  ) into v_caller_is_super;

  if not v_caller_is_super then
    raise exception 'Only super admins can invite staff';
  end if;

  if p_role not in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly') then
    raise exception 'Invalid admin role';
  end if;

  insert into public.admin_invitations (email, role, invited_by, note)
  values (lower(trim(p_email)), p_role, auth.uid(), coalesce(p_note, ''))
  returning id into v_id;

  perform public.admin_write_audit(
    'admin.invite',
    'admin_invitations',
    v_id::text,
    jsonb_build_object('email', lower(trim(p_email)), 'role', p_role)
  );

  return v_id;
end;
$$;
revoke all on function public.admin_invite_staff(text, text, text) from public, anon;
grant execute on function public.admin_invite_staff(text, text, text) to authenticated;

create or replace function public.admin_accept_invitation()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.admin_invitations%rowtype;
  v_email text;
begin
  v_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  if v_email = '' then
    return false;
  end if;

  select * into v_invite
  from public.admin_invitations
  where lower(email) = v_email
    and status = 'pending'
  order by created_at desc
  limit 1;

  if not found then
    return false;
  end if;

  insert into public.user_roles (user_id, role, status)
  values (auth.uid(), v_invite.role, 'active')
  on conflict (user_id, role) do update
    set status = 'active', updated_at = timezone('utc', now());

  update public.admin_invitations
  set status = 'accepted', accepted_at = timezone('utc', now())
  where id = v_invite.id;

  perform public.admin_write_audit(
    'admin.accept_invite',
    'user_roles',
    auth.uid()::text,
    jsonb_build_object('role', v_invite.role)
  );

  return true;
end;
$$;
revoke all on function public.admin_accept_invitation() from public, anon;
grant execute on function public.admin_accept_invitation() to authenticated;

notify pgrst, 'reload schema';
