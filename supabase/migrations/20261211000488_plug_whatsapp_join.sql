-- Plug Track, part 8 (Prompt 162): "JOIN <code>" sent to the bot by a number or user ID with no account. It waits beside the WhatsApp identity
-- and is used when that identity is linked to a new account. The old plain-text codes of Prompt 78 are cleared: nothing used them.
-- Down: supabase/rollbacks/20261211000488_plug_whatsapp_join.down.sql

-- Gives no answer on purpose: the sender must not learn whether a code exists.
create function public.plug_join_from_whatsapp(p_identity uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.plug_codes;
begin
  perform public.plug_service_only();
  if not public.plug_field_on() then return; end if;
  c := public.plug_code_find(p_code);
  if c.id is null then return; end if;
  insert into public.plug_referrals (referrer_user_id, referrer_mode, code_id, source, identity_id)
  select c.user_id, c.mode, c.id, 'WHATSAPP', i.id from public.whatsapp_identities i where i.id = p_identity and i.user_id is null
  on conflict (identity_id) where status = 'INVITED' and identity_id is not null do nothing;
end;
$$;
revoke all on function public.plug_join_from_whatsapp(uuid, text) from public, anon, authenticated;
grant execute on function public.plug_join_from_whatsapp(uuid, text) to service_role;

-- Runs after plug_remember_user_id (triggers fire by name). Linking a number never fails because of a code.
create function public.plug_take_join()
returns trigger language plpgsql security definer set search_path = public as $$
declare r public.plug_referrals; c public.plug_codes;
begin
  select * into r from public.plug_referrals where identity_id = new.id and status = 'INVITED' for update;
  if r.id is null then return new; end if;
  select * into c from public.plug_codes where id = r.code_id;
  if public.plug_attach(new.user_id, c, 'WHATSAPP', 'buyer', r.id) <> 'applied' then
    delete from public.plug_referrals where id = r.id and status = 'INVITED';
  end if;
  return new;
exception when others then
  perform public.ops_alert('plug_take_join', sqlstate);
  return new;
end;
$$;
revoke all on function public.plug_take_join() from public, anon, authenticated, service_role;
create trigger plug_take_join after update of user_id on public.whatsapp_identities
  for each row when (old.user_id is null and new.user_id is not null) execute function public.plug_take_join();

update public.whatsapp_identities set referral_code_attributed = null, referral_attributed_at = null where referral_code_attributed is not null;

notify pgrst, 'reload schema';
