-- A number that never made an account is deleted 90 days after its last message: identity, name, buyer, consents,
-- chat, outbox, drafts, counters and unsent requests. A count is kept, and the hash of a number that opted out.
-- Given-up jobs lose their payload after 30 days.

insert into public.app_settings (key, value) values ('whatsapp.unregistered_retention_days', '{"days": 90}'::jsonb) on conflict (key) do nothing;

create table if not exists public.whatsapp_optouts (
  phone_hash text primary key,
  opted_out_at timestamptz not null
);
create table if not exists public.whatsapp_purge_daily (
  day date primary key,
  identities integer not null default 0,
  failed integer not null default 0
);
alter table public.whatsapp_optouts enable row level security;
alter table public.whatsapp_purge_daily enable row level security;
revoke all on table public.whatsapp_optouts, public.whatsapp_purge_daily from anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_optouts, public.whatsapp_purge_daily to service_role;
grant select on table public.whatsapp_purge_daily to authenticated;
drop policy if exists whatsapp_optouts_service on public.whatsapp_optouts;
create policy whatsapp_optouts_service on public.whatsapp_optouts for all to service_role using (true) with check (true);
drop policy if exists whatsapp_purge_daily_service on public.whatsapp_purge_daily;
create policy whatsapp_purge_daily_service on public.whatsapp_purge_daily for all to service_role using (true) with check (true);
drop policy if exists whatsapp_purge_daily_admin_read on public.whatsapp_purge_daily;
create policy whatsapp_purge_daily_admin_read on public.whatsapp_purge_daily for select to authenticated using (public.is_admin());

-- START lifts the kept opt-out too.
create or replace function public.whatsapp_forget_optout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.whatsapp_optouts where phone_hash = new.phone_hash;
  return null;
end;
$$;
revoke all on function public.whatsapp_forget_optout() from public, anon, authenticated;
drop trigger if exists whatsapp_identities_forget_optout on public.whatsapp_identities;
create trigger whatsapp_identities_forget_optout after update of opted_out_at on public.whatsapp_identities
for each row when (old.opted_out_at is not null and new.opted_out_at is null)
execute function public.whatsapp_forget_optout();

create or replace function public.whatsapp_purge_unregistered(p_now timestamptz default now(), p_limit integer default 500)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz;
  v_i record;
  v_requests uuid[];
  v_threads uuid[];
  v_conversations uuid[];
  v_deleted integer := 0;
  v_failed integer := 0;
  v_summaries integer := 0;
  v_dead integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_cutoff := p_now - make_interval(days => greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'whatsapp.unregistered_retention_days'), 90), 30));

  for v_i in
    select i.id, i.phone_e164, i.phone_hash, i.opted_out_at
      from public.whatsapp_identities i
     where i.user_id is null
       and coalesce(i.last_inbound_at, i.created_at) < v_cutoff
       and not exists (select 1 from public.verified_phones p where p.phone_e164 = i.phone_e164 and p.released_at is null)
       and not exists (select 1 from public.whatsapp_buyers b where b.whatsapp_identity_id = i.id and b.claimed_user_id is not null)
       and not exists (select 1 from public.vendor_whatsapp_links l where l.identity_id = i.id)
       and not exists (select 1 from public.vendor_leads l where l.identity_id = i.id)
       and not exists (
         select 1 from public.requests r
          where (r.whatsapp_identity_id = i.id
                 or r.whatsapp_buyer_id in (select b.id from public.whatsapp_buyers b where b.whatsapp_identity_id = i.id))
            and (r.buyer_user_id is not null
                 or r.status::text not in ('draft', 'needs_clarification', 'waiting_for_account', 'expired', 'cancelled', 'closed')
                 or exists (select 1 from public.inspection_bookings x where x.request_id = r.id)
                 or exists (select 1 from public.deals x where x.request_id = r.id)
                 or exists (select 1 from public.claims x where x.request_id = r.id)
                 or exists (select 1 from public.support_tickets x where x.request_id = r.id)))
     order by coalesce(i.last_inbound_at, i.created_at)
     limit greatest(p_limit, 1)
     for update of i skip locked
  loop
    begin
      if v_i.opted_out_at is not null then
        insert into public.whatsapp_optouts (phone_hash, opted_out_at) values (v_i.phone_hash, v_i.opted_out_at)
        on conflict (phone_hash) do nothing;
      end if;
      v_requests := array(select r.id from public.requests r
                           where r.whatsapp_identity_id = v_i.id
                              or r.whatsapp_buyer_id in (select b.id from public.whatsapp_buyers b where b.whatsapp_identity_id = v_i.id));
      v_threads := array(select t.id from public.threads t where t.whatsapp_identity_id = v_i.id);
      v_conversations := array(
        select c.id from public.conversations c
         where (c.request_id = any (v_requests)
                or exists (select 1 from public.conversation_participants p where p.conversation_id = c.id and p.whatsapp_identity_id = v_i.id))
           and not exists (select 1 from public.conversation_participants p
                            where p.conversation_id = c.id and p.user_id is not null and p.role = 'buyer'));
      delete from public.messages where thread_id = any (v_threads) or conversation_id = any (v_conversations);
      delete from public.conversations where id = any (v_conversations);
      delete from public.requests where id = any (v_requests);
      delete from public.threads where id = any (v_threads);
      delete from public.phone_verify_attempts where sender_phone_e164 = v_i.phone_e164;
      delete from public.whatsapp_identities where id = v_i.id;
      v_deleted := v_deleted + 1;
    exception when others then
      v_failed := v_failed + 1;
      raise warning 'whatsapp_purge_failed %', sqlstate;
    end;
  end loop;

  if v_deleted > 0 or v_failed > 0 then
    insert into public.whatsapp_purge_daily as d (day, identities, failed)
    values ((p_now at time zone 'Africa/Lagos')::date, v_deleted, v_failed)
    on conflict (day) do update set identities = d.identities + excluded.identities, failed = d.failed + excluded.failed;
  end if;

  -- The short copy of an old message, kept for a number with no account.
  update public.messages m set body_summary = null, updated_at = timezone('utc', now())
    from public.threads t, public.whatsapp_identities i
   where m.thread_id = t.id and t.whatsapp_identity_id = i.id and i.user_id is null
     and m.body_summary is not null and m.created_at < v_cutoff
     and not public.conversation_under_review(m.conversation_id);
  get diagnostics v_summaries = row_count;

  -- A given-up job keeps its whole payload, which for WhatsApp holds the number, name and text.
  update public.job_dead_letters set payload = '{"cleared": true}'::jsonb
   where created_at < p_now - interval '30 days' and payload <> '{"cleared": true}'::jsonb;
  get diagnostics v_dead = row_count;

  return jsonb_build_object('deleted', v_deleted, 'failed', v_failed, 'summaries', v_summaries, 'dead_letters', v_dead);
end;
$$;
revoke all on function public.whatsapp_purge_unregistered(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.whatsapp_purge_unregistered(timestamptz, integer) to service_role;

create or replace function public.whatsapp_identity_ensure(
  p_phone_e164 text,
  p_phone_hash text,
  p_profile_name text,
  p_inbound_at timestamptz,
  p_consent_version text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.whatsapp_identities;
  v_created boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('wa:' || p_phone_e164));

  insert into public.whatsapp_identities (phone_e164, phone_hash, wa_profile_name, last_inbound_at, opted_in_at, consent_version)
  values (p_phone_e164, p_phone_hash, p_profile_name, p_inbound_at, p_inbound_at, p_consent_version)
  on conflict (phone_e164) do nothing
  returning * into v_row;

  if found then
    v_created := true;
    -- A number that opted out and was later deleted is still opted out.
    update public.whatsapp_identities
       set opted_out_at = (select o.opted_out_at from public.whatsapp_optouts o where o.phone_hash = p_phone_hash)
     where id = v_row.id and exists (select 1 from public.whatsapp_optouts o where o.phone_hash = p_phone_hash)
    returning * into v_row;
    if v_row.id is null then
      select * into v_row from public.whatsapp_identities where phone_e164 = p_phone_e164;
    end if;
  else
    update public.whatsapp_identities
       set wa_profile_name = coalesce(p_profile_name, wa_profile_name),
           last_inbound_at = p_inbound_at,
           phone_hash = p_phone_hash
     where phone_e164 = p_phone_e164
    returning * into v_row;
  end if;

  -- The number may already be verified on an account.
  if v_row.user_id is null then
    perform public.link_whatsapp_identity_to_user(v_row.id, p.user_id)
       from public.verified_phones p where p.phone_e164 = v_row.phone_e164 and p.released_at is null;
    if found then
      select * into v_row from public.whatsapp_identities where id = v_row.id;
    end if;
  end if;

  return jsonb_build_object('identity', to_jsonb(v_row), 'created', v_created);
end;
$$;

do $do$ begin
  perform cron.schedule('askalert-unregistered-whatsapp-purge', '37 3 * * *', $job$select public.whatsapp_purge_unregistered();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $do$;

notify pgrst, 'reload schema';
