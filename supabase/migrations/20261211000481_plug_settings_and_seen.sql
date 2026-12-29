-- Plug Track (Phase 16, Prompt 159), part 1: the settings, the two switches (both off) and the list of WhatsApp identities AskAlert has
-- ever verified, kept as one-way hashes. The list is filled whatever the switches say, or it would be wrong on the first day.
-- Down: supabase/rollbacks/20261211000481_plug_settings_and_seen.down.sql

insert into public.feature_switches (key, enabled) values ('plug_enabled', false), ('plug_referral_code_field', false) on conflict (key) do nothing;

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('plug_step1_credit', coalesce((select value_minor from public.price_settings where key = 'buyer_extra_request'), 20000), 0, 200000, 'plug', 'naira', 'Step 1, number verified: credit for one extra request'),
  ('plug_step2_credit', 30000, 0, 1000000, 'plug', 'naira', 'Step 2, one active friend: credit'),
  ('plug_step3_credit', 100000, 0, 2000000, 'plug', 'naira', 'Step 3, three active friends: credit'),
  ('plug_step4_discount', 100000, 0, 2000000, 'plug', 'naira', 'Step 4, first friend''s job cleared: money off the next plan'),
  ('plug_step5_credit', 100000, 0, 2000000, 'plug', 'naira', 'Step 5, three friends'' jobs cleared: credit'),
  ('plug_step5_plan', 2, 1, 2, 'plug', 'choice', 'Step 5 also gives one month of the paid plan'),
  ('plug_invitee_bonus', 0, 0, 1000000, 'plug', 'naira', 'Credit for the new person once their number is verified (0 means none)'),
  ('plug_activity', 1, 1, 2, 'plug', 'choice', 'What makes a friend active'),
  ('plug_vest_days', 7, 1, 90, 'plug', 'days', 'A friend must have been verified for'),
  ('plug_warranty_days', 7, 0, 180, 'plug', 'days', 'Shortest wait after a job is done before it counts'),
  ('plug_min_job', 500000, 0, 100000000, 'plug', 'naira', 'Smallest paid job that counts'),
  ('plug_user_month', 1000000, 0, 10000000, 'plug', 'naira', 'Most one person can be given in a month'),
  ('plug_referrals_day', 10, 1, 1000, 'plug', 'count', 'New friends one person can bring in a day'),
  ('plug_late_days', 7, 0, 60, 'plug', 'days', 'A code can still be entered after sign-up for'),
  ('plug_budget', 10000000, 0, 2000000000, 'plug', 'naira', 'Budget for all rewards'),
  ('plug_reward_days', 90, 7, 365, 'plug', 'days', 'A reward must be used within'),
  ('plug_cookie_days', 30, 1, 90, 'plug', 'days', 'An opened invite is remembered for'),
  ('plug_new_codes_day', 3, 1, 20, 'plug', 'count', 'New codes one person can make in a day'),
  ('plug_tries_hour', 10, 3, 100, 'plug', 'count', 'Codes one device or account can try in an hour'),
  ('plug_tries_network_hour', 100, 10, 2000, 'plug', 'count', 'Codes one network can try in an hour')
on conflict (key) do nothing;

-- Made here and never shown. Codes and hashes are worked out from it, so it must never change.
create table public.plug_secrets (
  id    text primary key default 'default' check (id = 'default'),
  value text not null check (length(value) >= 64)
);
insert into public.plug_secrets (value) values (encode(extensions.gen_random_bytes(32), 'hex'));

create table public.plug_invitee_identity_seen (
  identity_hash text primary key,
  kind          text not null check (kind in ('NUMBER', 'USER_ID')),
  -- Whose account it was first verified on. Empty once that account is gone: the identity stays seen.
  first_user_id uuid,
  first_seen_at timestamptz not null default timezone('utc', now())
);
create index plug_seen_user_idx on public.plug_invitee_identity_seen (first_user_id);

alter table public.plug_secrets enable row level security;
alter table public.plug_invitee_identity_seen enable row level security;
revoke all on public.plug_secrets, public.plug_invitee_identity_seen from public, anon, authenticated, service_role;
create policy plug_secrets_none on public.plug_secrets using (false) with check (false);
create policy plug_seen_none on public.plug_invitee_identity_seen using (false) with check (false);

create function public.plug_hash(p_kind text, p_value text)
returns text language sql stable security definer set search_path = public, extensions as $$
  select encode(extensions.hmac(p_kind || ':' || p_value, (select value from public.plug_secrets), 'sha256'), 'hex');
$$;
revoke all on function public.plug_hash(text, text) from public, anon, authenticated, service_role;

create function public.plug_seen_add(p_kind text, p_value text, p_user uuid, p_at timestamptz default null)
returns void language sql security definer set search_path = public as $$
  insert into public.plug_invitee_identity_seen (identity_hash, kind, first_user_id, first_seen_at)
  select public.plug_hash('seen', p_value), p_kind, p_user, coalesce(p_at, timezone('utc', now()))
   where coalesce(p_value, '') <> ''
  on conflict (identity_hash) do nothing;
$$;
revoke all on function public.plug_seen_add(text, text, uuid, timestamptz) from public, anon, authenticated, service_role;

create function public.plug_remember_verified()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'verified_phones' then
    perform public.plug_seen_add(case when public.wa_is_username(new.phone_e164) then 'USER_ID' else 'NUMBER' end, new.phone_e164, new.user_id);
  else
    perform public.plug_seen_add('USER_ID', new.bsuid_hash, new.user_id);
  end if;
  return new;
exception when others then
  -- Verifying a number never fails because of this list.
  perform public.ops_alert('plug_seen', sqlstate);
  return new;
end;
$$;
revoke all on function public.plug_remember_verified() from public, anon, authenticated, service_role;
create trigger plug_remember_verified after insert on public.verified_phones for each row execute function public.plug_remember_verified();
create trigger plug_remember_user_id after insert or update of user_id, bsuid_hash on public.whatsapp_identities
  for each row when (new.user_id is not null and new.bsuid_hash is not null) execute function public.plug_remember_verified();

-- Everyone verified until today, the earliest account first.
select count(public.plug_seen_add(case when public.wa_is_username(p.phone_e164) then 'USER_ID' else 'NUMBER' end, p.phone_e164, p.user_id, p.verified_at))
  from (select * from public.verified_phones order by verified_at, id) p;
select count(public.plug_seen_add('USER_ID', i.bsuid_hash, i.user_id, i.created_at))
  from (select * from public.whatsapp_identities where user_id is not null and bsuid_hash is not null order by created_at, id) i;

notify pgrst, 'reload schema';
