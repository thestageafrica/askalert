-- Prize Draw, part 1: tables and the switch. Everything is off, and the switch cannot go on before a legal sign-off is recorded.
-- Down: supabase/rollbacks/20261211000493_prize_campaigns.down.sql

create table public.legal_signoffs (
  id             uuid primary key default gen_random_uuid(),
  scope          text not null check (scope in ('prize_draw')),
  recorded_by    uuid not null,
  recorded_at    timestamptz not null default timezone('utc', now()),
  -- What the lawyer said and where the letter is kept. No file is stored here.
  reference_note text not null check (char_length(reference_note) between 20 and 1000),
  document_path  text check (char_length(document_path) <= 300)
);

create table public.prize_campaigns (
  id                    uuid primary key default gen_random_uuid(),
  title                 text not null check (char_length(title) between 3 and 80),
  description           text not null default '' check (char_length(description) <= 600),
  prize_type            text not null check (prize_type in ('PHYSICAL', 'CASH', 'VOUCHER')),
  prize_value_kobo      bigint not null check (prize_value_kobo > 0),
  period_months         integer not null check (period_months between 1 and 3),
  starts_at             timestamptz not null,
  ends_at               timestamptz not null,
  status                text not null default 'DRAFT' check (status in ('DRAFT', 'LIVE', 'CLOSED', 'DRAWN', 'FULFILLED', 'CANCELLED')),
  max_entries_per_user  integer not null default 3 check (max_entries_per_user between 1 and 10),
  min_job_value_kobo    bigint not null default 0 check (min_job_value_kobo >= 0),
  entries_per_referrals integer not null default 5 check (entries_per_referrals between 1 and 50),
  eligible_mode         text not null check (eligible_mode in ('buyer', 'vendor', 'both')),
  terms_version         integer not null default 0,
  terms_text            text not null default '' check (char_length(terms_text) <= 20000),
  -- SHA-256 of the seed. The seed itself is in prize_seeds, which nothing outside the draw can read.
  seed_commitment       text check (seed_commitment ~ '^[0-9a-f]{64}$'),
  free_entry_enabled    boolean not null default false,
  -- Set when entries freeze, before the draw.
  frozen_at             timestamptz,
  entries_count         integer,
  entries_hash          text check (entries_hash ~ '^[0-9a-f]{64}$'),
  drand_round           bigint,
  cancel_reason         text,
  created_by            uuid not null,
  created_at            timestamptz not null default timezone('utc', now()),
  updated_at            timestamptz not null default timezone('utc', now()),
  check (ends_at > starts_at),
  check ((frozen_at is null) = (entries_hash is null)),
  check (status <> 'CANCELLED' or cancel_reason is not null)
);
create unique index prize_campaigns_one_live on public.prize_campaigns (eligible_mode) where status = 'LIVE';

create table public.prize_seeds (
  campaign_id uuid primary key references public.prize_campaigns (id),
  seed        text not null check (seed ~ '^[0-9a-f]{64}$')
);

-- The tick "I am 18 or older and have read the terms". No date of birth is kept.
create table public.prize_consents (
  campaign_id   uuid not null references public.prize_campaigns (id),
  user_id       uuid not null,
  terms_version integer not null,
  agreed_at     timestamptz not null default timezone('utc', now()),
  primary key (campaign_id, user_id)
);

create table public.prize_entries (
  id                        uuid primary key default gen_random_uuid(),
  campaign_id               uuid not null references public.prize_campaigns (id),
  user_id                   uuid not null,
  ticket_number             integer not null check (ticket_number > 0),
  source                    text not null check (source in ('REFERRAL', 'FREE_ENTRY')),
  earned_from_cleared_count integer not null default 0 check (earned_from_cleared_count >= 0),
  status                    text not null default 'ACTIVE' check (status in ('ACTIVE', 'REMOVED')),
  removed_reason            text check (removed_reason ~ '^[a-z_]{3,40}$'),
  created_at                timestamptz not null default timezone('utc', now()),
  removed_at                timestamptz,
  unique (campaign_id, ticket_number),
  check ((status = 'REMOVED') = (removed_reason is not null))
);
create index prize_entries_user_idx on public.prize_entries (user_id, campaign_id);
create unique index prize_entries_one_free on public.prize_entries (campaign_id, user_id) where source = 'FREE_ENTRY';

-- The friends behind an entry. A friend counts for one entry only, in one campaign only.
create table public.prize_entry_friends (
  referral_id uuid primary key references public.plug_referrals (id) on delete cascade,
  entry_id    uuid not null references public.prize_entries (id) on delete cascade
);
create index prize_entry_friends_entry_idx on public.prize_entry_friends (entry_id);

create table public.prize_draws (
  id              uuid primary key default gen_random_uuid(),
  campaign_id     uuid not null unique references public.prize_campaigns (id),
  run_by          uuid not null,
  asked_at        timestamptz not null default timezone('utc', now()),
  second_approver uuid,
  approved_at     timestamptz,
  run_at          timestamptz,
  entries_count   integer,
  entries_hash    text,
  seed_revealed   text,
  drand_round     bigint,
  drand_value     text,
  -- Tries that did not get the public value, and who let the draw go on without it.
  tries           integer not null default 0,
  reduced_by      uuid,
  reduced_reason  text,
  winning_index   integer,
  winning_ticket  integer,
  status          text not null default 'ASKED' check (status in ('ASKED', 'APPROVED', 'DRAWN', 'NO_ENTRIES')),
  check (second_approver is distinct from run_by),
  check (status = 'ASKED' or second_approver is not null)
);

create table public.prize_winners (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.prize_campaigns (id),
  user_id      uuid not null,
  ticket_number integer not null,
  -- 1 for the ticket that was drawn, 2 for the next one after a forfeit, and so on.
  place        integer not null default 1,
  status       text not null default 'NOTIFIED' check (status in ('NOTIFIED', 'VERIFIED', 'FULFILLED', 'UNCLAIMED', 'FORFEITED')),
  name_consent boolean not null default false,
  notified_at  timestamptz not null default timezone('utc', now()),
  claim_by     timestamptz not null,
  verified_at  timestamptz,
  fulfilled_at timestamptz,
  ended_reason text,
  proof_path   text,
  unique (campaign_id, place),
  unique (campaign_id, user_id)
);
create unique index prize_winners_one_live on public.prize_winners (campaign_id) where status in ('NOTIFIED', 'VERIFIED', 'FULFILLED');

do $$
declare t text;
begin
  foreach t in array array['legal_signoffs', 'prize_campaigns', 'prize_seeds', 'prize_consents', 'prize_entries', 'prize_entry_friends', 'prize_draws', 'prize_winners'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
    if t = 'prize_seeds' then
      revoke all on public.prize_seeds from service_role;
      create policy prize_seeds_nobody on public.prize_seeds for all using (false);
    else
      execute format('create policy %I on public.%I for select to service_role using (true)', t || '_service', t);
    end if;
  end loop;
end $$;

-- What was signed, committed or drawn is never rewritten, whoever asks.
create function public.prize_keep()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_table_name in ('legal_signoffs', 'prize_seeds') then raise exception 'prize_locked' using errcode = '42501'; end if;
  if tg_table_name = 'prize_campaigns' then
    if old.seed_commitment is not null and new.seed_commitment is distinct from old.seed_commitment
       or old.frozen_at is not null and (new.frozen_at, new.entries_count, new.entries_hash, new.drand_round) is distinct from (old.frozen_at, old.entries_count, old.entries_hash, old.drand_round)
       or old.status <> 'DRAFT' and (new.title, new.description, new.prize_type, new.prize_value_kobo, new.starts_at, new.ends_at, new.max_entries_per_user, new.min_job_value_kobo, new.entries_per_referrals,
            new.eligible_mode, new.terms_version, new.terms_text, new.free_entry_enabled) is distinct from (old.title, old.description, old.prize_type, old.prize_value_kobo, old.starts_at, old.ends_at,
            old.max_entries_per_user, old.min_job_value_kobo, old.entries_per_referrals, old.eligible_mode, old.terms_version, old.terms_text, old.free_entry_enabled) then
      raise exception 'prize_locked' using errcode = '42501';
    end if;
  elsif tg_table_name = 'prize_entries' then
    if (new.campaign_id, new.user_id, new.ticket_number, new.source) is distinct from (old.campaign_id, old.user_id, old.ticket_number, old.source) or old.status = 'REMOVED' then
      raise exception 'prize_locked' using errcode = '42501';
    end if;
  elsif old.status in ('DRAWN', 'NO_ENTRIES') then
    raise exception 'prize_locked' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger prize_keep before update or delete on public.legal_signoffs for each row execute function public.prize_keep();
create trigger prize_keep before update or delete on public.prize_seeds for each row execute function public.prize_keep();
create trigger prize_keep before update on public.prize_campaigns for each row execute function public.prize_keep();
create trigger prize_keep before update on public.prize_entries for each row execute function public.prize_keep();
create trigger prize_keep before update on public.prize_draws for each row execute function public.prize_keep();

insert into public.feature_switches (key, enabled, reason) values ('prize_draw_enabled', false, 'Off until a lawyer has signed off');

create function public.prize_switch_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.key = 'prize_draw_enabled' and new.enabled and not exists (select 1 from public.legal_signoffs where scope = 'prize_draw') then
    raise exception 'legal_signoff_required' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger prize_switch_guard before insert or update of enabled on public.feature_switches for each row execute function public.prize_switch_guard();
revoke all on function public.prize_keep(), public.prize_switch_guard() from public, anon, authenticated, service_role;

-- The prize picture goes through the same scanner, clean copy and private links as the shop pictures.
alter table public.club_images drop constraint club_images_owner_kind_check;
alter table public.club_images add constraint club_images_owner_kind_check check (owner_kind in ('request', 'product', 'batch', 'review', 'claim', 'prize', 'prize_proof'));
select public.migration_patch('493', 'public.club_image_owner(text, uuid)', array[
  $a$    when 'request' then public.club_visible(auth.uid())$a$,
  $a$    when 'prize' then public.has_admin_role(array['admin_super']) and exists (select 1 from public.prize_campaigns where id = p_owner and status = 'DRAFT')
    when 'prize_proof' then public.has_admin_role(array['admin_super', 'admin_operations']) and exists (select 1 from public.prize_winners where id = p_owner and status = 'VERIFIED')
    when 'request' then public.club_visible(auth.uid())$a$]);
select public.migration_patch('493', 'public.club_image_visible(public.club_images)', array[
  $a$  return i.status = 'clean' and public.club_visible(auth.uid()) and case i.owner_kind$a$,
  $a$  if i.owner_kind = 'prize' then
    return i.status = 'clean' and public.feature_on('prize_draw_enabled') and exists (select 1 from public.prize_campaigns where id = i.owner_id and status not in ('DRAFT', 'CANCELLED'));
  end if;
  return i.status = 'clean' and public.club_visible(auth.uid()) and case i.owner_kind$a$]);

notify pgrst, 'reload schema';
