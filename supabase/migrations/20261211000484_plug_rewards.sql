-- Plug Track, part 4: progress, rewards, their history and the budget. Tables only: nothing is given until 485.
-- Down: supabase/rollbacks/20261211000484_plug_rewards.down.sql

create table public.plug_track_progress (
  user_id       uuid not null,
  mode          text not null check (mode in ('buyer', 'vendor')),
  step_reached  integer not null default 0 check (step_reached between 0 and 6),
  joined_count  integer not null default 0 check (joined_count >= 0),
  active_count  integer not null default 0 check (active_count >= 0),
  cleared_count integer not null default 0 check (cleared_count >= 0),
  updated_at    timestamptz not null default timezone('utc', now()),
  primary key (user_id, mode)
);

create table public.plug_rewards (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null,
  mode               text not null check (mode in ('buyer', 'vendor')),
  -- 0 is the credit for a new person who came with a code.
  step               integer not null check (step between 0 and 6),
  kind               text not null check (kind in ('WHATSAPP_REQUEST', 'FEE_WAIVER', 'STARTER_DISCOUNT', 'STARTER_PLAN', 'CREDIT')),
  -- Kobo. Credit, or money off a plan; 0 for the free month.
  amount_minor       integer not null check (amount_minor >= 0),
  -- What it was worth on the day it was given, whatever the settings say later.
  value_minor        integer not null check (value_minor >= 0),
  used_minor         integer not null default 0 check (used_minor >= 0 and used_minor <= amount_minor),
  -- Spent before it was taken back. Written down, never charged.
  debt_minor         integer not null default 0 check (debt_minor >= 0),
  status             text not null default 'PENDING_VEST' check (status in ('PENDING_VEST', 'VESTED', 'USED', 'CLAWED_BACK', 'EXPIRED')),
  source_referral_id uuid references public.plug_referrals (id),
  subscription_id    uuid,
  payment_id         uuid,
  created_at         timestamptz not null default timezone('utc', now()),
  vests_at           timestamptz,
  vested_at          timestamptz,
  expires_at         timestamptz,
  ended_at           timestamptz,
  seen_at            timestamptz,
  check (status = 'PENDING_VEST' or vested_at is not null or status = 'CLAWED_BACK')
);
-- A step gives each of its rewards once. One that was taken back can be earned again with another friend.
create unique index plug_rewards_once on public.plug_rewards (user_id, mode, step, kind) where status <> 'CLAWED_BACK';
create index plug_rewards_live_idx on public.plug_rewards (user_id, mode, vested_at) where status = 'VESTED';
create index plug_rewards_expiry_idx on public.plug_rewards (expires_at) where status = 'VESTED';
create index plug_rewards_month_idx on public.plug_rewards (user_id, created_at);

create table public.plug_reward_events (
  id          bigint generated always as identity primary key,
  reward_id   uuid not null references public.plug_rewards (id) on delete cascade,
  user_id     uuid not null,
  mode        text not null,
  event       text not null check (event in ('granted', 'vested', 'used', 'expired', 'clawed_back', 'debt')),
  value_minor integer not null check (value_minor >= 0),
  -- The wallet movement, when there was one.
  ledger_id   uuid,
  created_at  timestamptz not null default timezone('utc', now())
);
create index plug_reward_events_user_idx on public.plug_reward_events (user_id, mode, created_at desc);

create table public.plug_budget (
  id          text primary key default 'default' check (id = 'default'),
  spent_minor bigint not null default 0 check (spent_minor >= 0),
  -- Set when a reward could not be given because the budget was used up. Cleared by the next one that is given.
  short_since timestamptz,
  updated_at  timestamptz not null default timezone('utc', now())
);
insert into public.plug_budget default values;

do $$
declare t text;
begin
  foreach t in array array['plug_track_progress', 'plug_rewards', 'plug_reward_events', 'plug_budget'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
    execute format('create policy %I on public.%I for select to service_role using (true)', t || '_service', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
