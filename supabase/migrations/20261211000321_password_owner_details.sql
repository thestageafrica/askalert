-- A new password may not contain the person's own email name or number, so the server needs them: for a signed-in
-- change, and for a reset link before it is used up.

create or replace function public.account_password_context(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return (select jsonb_build_object('id', u.id, 'email', u.email, 'phone', coalesce(
            (select p.phone_e164 from public.verified_phones p where p.user_id = u.id and p.released_at is null limit 1),
            (select p.phone_e164 from public.profiles p where p.id = u.id)))
            from auth.users u where u.id = p_user_id);
end;
$$;

-- The same for the account behind a live link, without using the link.
create or replace function public.password_reset_peek(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return (select public.account_password_context(t.user_id) from public.password_reset_tokens t
           where t.token_hash = p_token_hash and t.used_at is null and t.expires_at > timezone('utc', now()));
end;
$$;

revoke all on function public.account_password_context(uuid), public.password_reset_peek(text) from public, anon, authenticated;
grant execute on function public.account_password_context(uuid), public.password_reset_peek(text) to service_role;

notify pgrst, 'reload schema';
