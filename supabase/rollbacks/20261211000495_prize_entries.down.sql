-- Down for 20261211000495_prize_entries.sql. 496 comes off first. Tickets that exist stay; no new one is made or removed.
drop trigger if exists prize_touch on public.plug_referrals;
drop function if exists public.my_prize_claim(uuid, boolean, integer), public.prize_freeze(uuid), public.prize_round_at(timestamptz), public.prize_sha(text), public.prize_tickets(uuid), public.prize_touch(),
  public.prize_refresh(uuid, uuid, boolean), public.prize_job_ok(public.plug_referrals, bigint);
alter table public.prize_entries drop column if exists seen_at;
notify pgrst, 'reload schema';
