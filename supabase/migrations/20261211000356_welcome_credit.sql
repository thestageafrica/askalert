-- Pricing settings (part 3): credit given once to a vendor when they are first approved. The amount is on the
-- Pricing page; 0 turns it off. Down: supabase/rollbacks/20261211000356_welcome_credit.down.sql

create or replace function public.give_welcome_credit()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_amount integer;
begin
  v_amount := public.price_of('welcome_credit');
  if coalesce(v_amount, 0) > 0 then
    perform public.credit_ledger_apply(new.user_id, 'vendor', 'grant', v_amount, 'Welcome credit',
      'welcome_credit:' || new.user_id::text, null, jsonb_build_object('action', 'welcome_credit', 'price_minor', v_amount));
  end if;
  return new;
exception when others then
  -- An approval must never fail because of the credit.
  perform public.ops_alert('welcome_credit', sqlstate);
  return new;
end;
$$;
revoke all on function public.give_welcome_credit() from public, anon, authenticated;
drop trigger if exists vendor_profiles_welcome_credit on public.vendor_profiles;
create trigger vendor_profiles_welcome_credit after update of status on public.vendor_profiles
  for each row when (new.status = 'approved' and old.status is distinct from new.status)
  execute function public.give_welcome_credit();

notify pgrst, 'reload schema';
