-- One WhatsApp number, two messages at once.
--   * The old lock was a session-level advisory lock taken in one database call and released in another. Behind a connection pool
--     the two calls can use different connections, so it neither serialised the messages nor reliably let go.
--   * The identity is now read or created by ONE function, under a transaction-level lock, with ON CONFLICT.
--   * Holding a number while its message is processed is a short lease in a table, which any connection can release.
-- Down: supabase/rollbacks/20261211000311_whatsapp_safe_concurrency.down.sql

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
  else
    update public.whatsapp_identities
       set wa_profile_name = coalesce(p_profile_name, wa_profile_name),
           last_inbound_at = p_inbound_at,
           phone_hash = p_phone_hash
     where phone_e164 = p_phone_e164
    returning * into v_row;
  end if;

  return jsonb_build_object('identity', to_jsonb(v_row), 'created', v_created);
end;
$$;
revoke all on function public.whatsapp_identity_ensure(text, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.whatsapp_identity_ensure(text, text, text, timestamptz, text) to service_role;

create or replace function public.whatsapp_buyer_ensure(p_identity_id uuid, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.whatsapp_buyers (whatsapp_identity_id, display_name)
  values (p_identity_id, coalesce(p_display_name, ''))
  on conflict (whatsapp_identity_id) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.whatsapp_buyers where whatsapp_identity_id = p_identity_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.whatsapp_buyer_ensure(uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_buyer_ensure(uuid, text) to service_role;

create table public.whatsapp_identity_leases (
  identity_id uuid primary key references public.whatsapp_identities (id) on delete cascade,
  token uuid not null,
  expires_at timestamptz not null
);
alter table public.whatsapp_identity_leases enable row level security;
revoke all on public.whatsapp_identity_leases from public, anon, authenticated;
create policy whatsapp_identity_leases_service on public.whatsapp_identity_leases
  for all to service_role using (true) with check (true);

drop function if exists public.lock_whatsapp_identity(uuid);
drop function if exists public.unlock_whatsapp_identity(uuid);

create or replace function public.lock_whatsapp_identity(p_identity_id uuid, p_token uuid, p_lease_seconds integer default 60)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.whatsapp_identity_leases as l (identity_id, token, expires_at)
  values (p_identity_id, p_token, clock_timestamp() + make_interval(secs => greatest(p_lease_seconds, 1)))
  on conflict (identity_id) do update
    set token = excluded.token, expires_at = excluded.expires_at
    where l.expires_at <= clock_timestamp() or l.token = excluded.token;
  return found;
end;
$$;
revoke all on function public.lock_whatsapp_identity(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.lock_whatsapp_identity(uuid, uuid, integer) to service_role;

create or replace function public.unlock_whatsapp_identity(p_identity_id uuid, p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  delete from public.whatsapp_identity_leases where identity_id = p_identity_id and token = p_token;
  return found;
end;
$$;
revoke all on function public.unlock_whatsapp_identity(uuid, uuid) from public, anon, authenticated;
grant execute on function public.unlock_whatsapp_identity(uuid, uuid) to service_role;
