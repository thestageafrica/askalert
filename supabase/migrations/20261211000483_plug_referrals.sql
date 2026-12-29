-- Plug Track, part 3: who brought whom, and the one rule that decides it. Nothing here shows a name, a number or a code.
-- Down: supabase/rollbacks/20261211000483_plug_referrals.down.sql

create table public.plug_referrals (
  id                    uuid primary key default gen_random_uuid(),
  referrer_user_id      uuid not null,
  -- The referrer's track this friend counts on, as their code stood that day.
  referrer_mode         text not null check (referrer_mode in ('buyer', 'vendor')),
  invitee_user_id       uuid unique,
  code_id               uuid not null references public.plug_codes (id),
  source                text not null check (source in ('LINK', 'TYPED', 'WHATSAPP', 'LATE_ENTRY')),
  mode_of_signup        text not null default 'buyer' check (mode_of_signup in ('buyer', 'vendor')),
  status                text not null default 'INVITED' check (status in ('INVITED', 'JOINED', 'VERIFIED', 'ACTIVE', 'FIRST_JOB_PAID', 'CLEARED', 'REVERSED', 'REJECTED')),
  -- A WhatsApp number that sent the code before it had an account.
  identity_id           uuid references public.whatsapp_identities (id) on delete cascade,
  created_at            timestamptz not null default timezone('utc', now()),
  joined_at             timestamptz,
  verified_at           timestamptz,
  active_at             timestamptz,
  first_paid_booking_id uuid,
  first_paid_at         timestamptz,
  -- When a paid job is due to count, as last worked out.
  clears_at             timestamptz,
  cleared_at            timestamptz,
  reversed_at           timestamptz,
  reverse_reason_code   text check (reverse_reason_code ~ '^[a-z_]{3,40}$'),
  review_flag           boolean not null default false,
  review_reason_code    text check (review_reason_code ~ '^[a-z_]{3,40}$'),
  checked_at            timestamptz,
  check (invitee_user_id is null or invitee_user_id <> referrer_user_id),
  check (invitee_user_id is not null or status = 'INVITED'),
  check (status = 'INVITED' or joined_at is not null)
);
create index plug_referrals_referrer_idx on public.plug_referrals (referrer_user_id, referrer_mode, status);
create index plug_referrals_open_idx on public.plug_referrals (checked_at nulls first) where status not in ('INVITED', 'REVERSED', 'REJECTED');
create index plug_referrals_code_idx on public.plug_referrals (code_id);
create unique index plug_referrals_identity_idx on public.plug_referrals (identity_id) where status = 'INVITED' and identity_id is not null;
create index plug_referrals_invited_idx on public.plug_referrals (created_at) where status = 'INVITED';
alter table public.plug_referrals enable row level security;
revoke all on public.plug_referrals from public, anon, authenticated;
revoke insert, update, delete, truncate on public.plug_referrals from service_role;
create policy plug_referrals_service on public.plug_referrals for select to service_role using (true);

-- True when every WhatsApp identity this person has verified was first seen on this account.
create function public.plug_identity_is_new(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with mine as (
    select public.plug_hash('seen', p.phone_e164) as h from public.verified_phones p where p.user_id = p_user
    union
    select public.plug_hash('seen', i.bsuid_hash) from public.whatsapp_identities i where i.user_id = p_user and i.bsuid_hash is not null
  )
  select exists (select 1 from mine) and not exists (
    select 1 from mine left join public.plug_invitee_identity_seen s on s.identity_hash = mine.h where s.first_user_id is distinct from p_user);
$$;

create function public.plug_has_paid(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payments p where p.buyer_user_id = p_user and p.booking_id is not null and p.paid_at is not null)
      or exists (select 1 from public.payments p join public.bookings b on b.id = p.booking_id where b.vendor_user_id = p_user and p.paid_at is not null);
$$;

create function public.plug_source_rank(p_source text)
returns integer language sql immutable set search_path = public as $$
  select case p_source when 'TYPED' then 3 when 'WHATSAPP' then 2 when 'LINK' then 1 else 0 end;
$$;

-- Gives a new account its one referrer. The answer is an outcome word for our own code: the screens turn every refusal into the same sentence.
-- Before the number is verified a stronger source replaces a weaker one (typed, then WhatsApp, then link), and the first of equals stays.
create function public.plug_attach(p_user uuid, p_code public.plug_codes, p_source text, p_mode text default 'buyer', p_ticket uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  r public.plug_referrals; v_now timestamptz := timezone('utc', now()); v_made timestamptz; v_verified boolean;
  v_mode text := case when p_mode = 'vendor' then 'vendor' else 'buyer' end;
begin
  if not public.feature_on('plug_enabled') then return 'off'; end if;
  if p_code.id is null or p_code.status <> 'ACTIVE' or p_user is null or p_code.user_id = p_user then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtext('plug_attach:' || p_user::text));
  select created_at into v_made from public.profiles where id = p_user and deletion_requested_at is null and deleted_at is null;
  -- Someone who has had an account for longer than the late window is not a new person, however they come in.
  if v_made is null or v_made < v_now - make_interval(days => greatest(public.usage_setting('plug_late_days', 7), case when p_source = 'LATE_ENTRY' then 0 else 1 end))
     or public.plug_has_paid(p_user) then
    return 'too_late';
  end if;
  v_verified := exists (select 1 from public.verified_phones where user_id = p_user);
  if v_verified and not public.plug_identity_is_new(p_user) then return 'not_new'; end if;

  select * into r from public.plug_referrals where invitee_user_id = p_user for update;
  if r.id is not null then
    if r.code_id = p_code.id then return 'applied'; end if;
    if p_source = 'LATE_ENTRY' or r.status <> 'JOINED' or v_verified and p_source <> 'WHATSAPP'
       or public.plug_source_rank(p_source) <= public.plug_source_rank(r.source) then
      return 'taken';
    end if;
  end if;
  if (select count(*) from public.plug_referrals where referrer_user_id = p_code.user_id and joined_at > v_now - interval '1 day' and id is distinct from r.id)
     >= public.usage_setting('plug_referrals_day', 10) then
    return 'limit';
  end if;

  if r.id is not null then
    update public.plug_referrals set referrer_user_id = p_code.user_id, referrer_mode = p_code.mode, code_id = p_code.id, source = p_source, joined_at = v_now where id = r.id;
    if p_ticket is not null then delete from public.plug_referrals where id = p_ticket and status = 'INVITED'; end if;
  elsif p_ticket is not null then
    update public.plug_referrals set invitee_user_id = p_user, status = 'JOINED', joined_at = v_now, mode_of_signup = v_mode, source = p_source, identity_id = null
     where id = p_ticket and status = 'INVITED';
    if not found then return 'invalid'; end if;
  else
    insert into public.plug_referrals (referrer_user_id, referrer_mode, invitee_user_id, code_id, source, mode_of_signup, status, joined_at)
    values (p_code.user_id, p_code.mode, p_user, p_code.id, p_source, v_mode, 'JOINED', v_now);
  end if;
  return 'applied';
end;
$$;
revoke all on function public.plug_identity_is_new(uuid), public.plug_has_paid(uuid), public.plug_source_rank(text),
  public.plug_attach(uuid, public.plug_codes, text, text, uuid) from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
