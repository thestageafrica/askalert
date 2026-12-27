-- Signing in with a WhatsApp number: the server turns a verified number into the account's email. Only the
-- sign-in and password functions may ask; no browser role can.
create or replace function public.account_email_for_phone(p_phone text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  -- Verified, still in use, and on exactly one account.
  return (select min(u.email)
            from public.verified_phones p join auth.users u on u.id = p.user_id
           where p.phone_e164 = p_phone and p.released_at is null
          having count(distinct p.user_id) = 1);
end;
$$;
revoke all on function public.account_email_for_phone(text) from public, anon, authenticated;
grant execute on function public.account_email_for_phone(text) to service_role;

notify pgrst, 'reload schema';
