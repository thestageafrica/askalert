-- Prize winners' details: the key leaves the database. It lives only in the Edge Function secret PRIZE_WINNER_KEY. The Edge Function
-- prize-details locks and opens them; the database keeps the locked text and the name of the key, and can open nothing.
-- Details locked the old way cannot be moved without a key in here, so they are deleted and those winners are asked again.
-- Down: supabase/rollbacks/20261211000503_prize_details_key.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('503', p_sig, p_pairs);
$$;

update public.prize_winners w set status = 'NOTIFIED', verified_at = null, claim_by = timezone('utc', now()) + make_interval(days => public.usage_setting('prize_claim_days', 7))
 where w.status = 'VERIFIED' and exists (select 1 from public.prize_winner_details d where d.winner_id = w.id);
delete from public.prize_winner_details;
alter table public.prize_winner_details drop column sealed;
alter table public.prize_winner_details add column key_id text not null check (key_id ~ '^k[1-9]$');
alter table public.prize_winner_details add column sealed text not null check (sealed ~ '^[A-Za-z0-9+/]+={0,2}$' and char_length(sealed) between 40 and 4000);

-- What the server last said about its key: which one it uses, never the key.
create table public.prize_key_state (
  only_row   boolean primary key default true check (only_row),
  key_id     text check (key_id ~ '^k[1-9]$'),
  unreadable integer not null default 0 check (unreadable >= 0),
  seen_at    timestamptz not null default timezone('utc', now())
);
alter table public.prize_key_state enable row level security;
revoke all on public.prize_key_state from public, anon, authenticated, service_role;
create policy prize_key_state_service on public.prize_key_state for all to service_role using (true) with check (true);

create or replace function public.prize_key_ready() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.prize_key_state where key_id is not null and seen_at > timezone('utc', now()) - interval '1 hour');
$$;

/* The server reports its newest key, and how many details it could not open. Null means the secret is not set. */
create or replace function public.service_prize_key_seen(p_key_id text, p_unreadable integer default 0)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  insert into public.prize_key_state (only_row, key_id, unreadable, seen_at) values (true, p_key_id, greatest(coalesce(p_unreadable, 0), 0), timezone('utc', now()))
  on conflict (only_row) do update set key_id = excluded.key_id, unreadable = excluded.unreadable, seen_at = excluded.seen_at;
end;
$$;

/* What the winner may send now: the kind of prize decides which details are kept. */
create or replace function public.service_prize_asked(p_user uuid, p_winner uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare w public.prize_winners;
begin
  perform public.plug_service_only();
  select * into w from public.prize_winners where id = p_winner and user_id = p_user;
  if w.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if w.status <> 'NOTIFIED' or w.claim_by <= timezone('utc', now()) then raise exception 'prize_locked' using errcode = '22023'; end if;
  return (select prize_type from public.prize_campaigns where id = w.campaign_id);
end;
$$;

create or replace function public.service_prize_confirm(p_user uuid, p_winner uuid, p_name_consent boolean, p_key_id text, p_sealed text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  perform 1 from public.prize_winners where id = p_winner for update;
  perform public.service_prize_asked(p_user, p_winner);
  insert into public.prize_winner_details (winner_id, key_id, sealed) values (p_winner, p_key_id, p_sealed);
  update public.prize_winners set status = 'VERIFIED', verified_at = timezone('utc', now()), name_consent = coalesce(p_name_consent, false) where id = p_winner;
  perform public.prize_audit('prize_confirmed', (select campaign_id from public.prize_winners where id = p_winner), jsonb_build_object('winner_id', p_winner));
end;
$$;
drop function public.my_prize_confirm(uuid, boolean, jsonb);

/* The locked text for a super admin who has just entered a new code. The Edge Function calls this with the person's own sign-in and opens it. */
create or replace function public.admin_prize_details(p_winner uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_campaign uuid; v_type text; d public.prize_winner_details;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if not public.totp_entered_recently() then raise exception 'fresh_code_required' using errcode = '42501'; end if;
  perform public.prize_reason(p_reason);
  select c.id, c.prize_type into v_campaign, v_type from public.prize_winners w join public.prize_campaigns c on c.id = w.campaign_id where w.id = p_winner;
  select * into d from public.prize_winner_details where winner_id = p_winner;
  if d.winner_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform public.prize_audit('prize_details_opened', v_campaign, jsonb_build_object('winner_id', p_winner, 'key_id', d.key_id, 'reason', btrim(p_reason)));
  return jsonb_build_object('prize_type', v_type, 'key_id', d.key_id, 'sealed', d.sealed);
end;
$$;

/* A new key: the server reads what an older key locked, locks it again and sends it back. */
create or replace function public.service_prize_old_details(p_key_id text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  return coalesce((select jsonb_agg(x) from (select winner_id, key_id, sealed from public.prize_winner_details where key_id <> p_key_id order by created_at limit 50) x), '[]'::jsonb);
end;
$$;
create or replace function public.service_prize_rewrite(p_winner uuid, p_was text, p_key_id text, p_sealed text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  -- Only the text the server has read is replaced.
  update public.prize_winner_details set key_id = p_key_id, sealed = p_sealed where winner_id = p_winner and sealed = p_was;
  return found;
end;
$$;

select pg_temp.patch('public.prize_checks(prize_campaigns)', array[
  $a$    'terms', c.terms_version > 0$a$, $a$    'key', public.prize_key_ready(),
    'terms', c.terms_version > 0$a$]);
select pg_temp.patch('public.admin_prize_campaigns()', array[
  $a$  return jsonb_build_object('on', public.feature_on('prize_draw_enabled'),$a$, $a$  return jsonb_build_object('on', public.feature_on('prize_draw_enabled'),
    'key', jsonb_build_object('ready', public.prize_key_ready(), 'seen_at', (select seen_at from public.prize_key_state), 'unreadable', coalesce((select unreadable from public.prize_key_state), 0)),$a$]);

revoke all on function public.prize_key_ready(), public.service_prize_key_seen(text, integer), public.service_prize_asked(uuid, uuid), public.service_prize_confirm(uuid, uuid, boolean, text, text),
  public.admin_prize_details(uuid, text), public.service_prize_old_details(text), public.service_prize_rewrite(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_prize_key_seen(text, integer), public.service_prize_asked(uuid, uuid), public.service_prize_confirm(uuid, uuid, boolean, text, text),
  public.service_prize_old_details(text), public.service_prize_rewrite(uuid, text, text, text) to service_role;
grant execute on function public.admin_prize_details(uuid, text) to authenticated;

notify pgrst, 'reload schema';
