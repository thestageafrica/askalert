-- Prompt 71: server-side identity check (Bytid liveness + face match).
-- The liveness session id and the mismatch count live in a private table that only the service
-- role can reach. The ID number is decrypted only inside the Edge Function's service-role call
-- and is never returned to a browser or logged.

create table if not exists private.vendor_identity_liveness (
  vendor_profile_id uuid primary key references public.vendor_profiles (id) on delete cascade,
  session_id text not null check (char_length(session_id) between 1 and 100),
  -- Face mismatches so far. The first try and one retry are allowed. After that an admin decides.
  mismatches integer not null default 0 check (mismatches >= 0),
  updated_at timestamptz not null default timezone('utc', now())
);

revoke all on private.vendor_identity_liveness from public, anon, authenticated;

-- Stores the liveness session the vendor is sent to. Service role only.
-- The mismatch count is kept when a new session replaces the old one.
create or replace function public.record_vendor_identity_liveness(
  p_vendor_profile_id uuid,
  p_session_id text
)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  insert into private.vendor_identity_liveness (vendor_profile_id, session_id, updated_at)
  values (p_vendor_profile_id, p_session_id, timezone('utc', now()))
  on conflict (vendor_profile_id) do update
  set session_id = excluded.session_id,
      updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.record_vendor_identity_liveness(uuid, text) from public, anon, authenticated;
grant execute on function public.record_vendor_identity_liveness(uuid, text) to service_role;

-- Returns what the identity check needs: the kind, the decrypted ID number and the
-- liveness session that has to be passed. Service role only.
create or replace function public.vendor_identity_check_inputs(p_vendor_profile_id uuid)
returns table (kind text, id_number text, liveness_session_id text)
language plpgsql
stable
security definer
set search_path = public, extensions, private
as $$
declare
  v_key text;
  v_kind text;
  v_cipher bytea;
  v_digits text;
  v_session text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select i.kind, i.ciphertext into v_kind, v_cipher
  from private.vendor_identity_numbers i
  where i.vendor_profile_id = p_vendor_profile_id;

  if v_cipher is null then
    raise exception 'no_identity_number' using errcode = 'P0002';
  end if;

  select l.session_id into v_session
  from private.vendor_identity_liveness l
  where l.vendor_profile_id = p_vendor_profile_id;

  if v_session is null then
    raise exception 'no_liveness_session' using errcode = 'P0002';
  end if;

  select key into v_key from private.app_keys where name = 'vendor_identity';
  v_digits := pgp_sym_decrypt(v_cipher, v_key);

  return query select v_kind, v_digits, v_session;
end;
$$;

revoke all on function public.vendor_identity_check_inputs(uuid) from public, anon, authenticated;
grant execute on function public.vendor_identity_check_inputs(uuid) to service_role;

-- What the server knows about a vendor's checks: the saved result, the mismatch count and whether
-- an ID number is saved. The Edge Function uses it to stop a paid check that should not run.
-- Service role only.
create or replace function public.vendor_identity_state(p_vendor_profile_id uuid)
returns table (identity_check_status text, mismatches integer, has_id_number boolean)
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  return query
  select p.identity_check_status::text,
         coalesce((select l.mismatches from private.vendor_identity_liveness l where l.vendor_profile_id = p.id), 0),
         exists (select 1 from private.vendor_identity_numbers n where n.vendor_profile_id = p.id)
  from public.vendor_profiles p
  where p.id = p_vendor_profile_id;
end;
$$;

revoke all on function public.vendor_identity_state(uuid) from public, anon, authenticated;
grant execute on function public.vendor_identity_state(uuid) to service_role;

-- The server (Edge Function) records the result of an identity check. The number itself is never stored here.
-- A mismatch never rejects and never changes the vendor's profile status. The first mismatch lets
-- the vendor try once more. The second saves mismatch_final, which counts as finished for the
-- submit rules, and an admin decides by hand. Returns the mismatch count so far.
create or replace function public.record_vendor_identity_check(
  p_vendor_profile_id uuid,
  p_result text
)
returns integer
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_mismatches integer := 0;
  v_status text := p_result;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_result not in ('matched', 'mismatch', 'manual') then
    raise exception 'invalid_result' using errcode = '22023';
  end if;

  if p_result = 'mismatch' then
    update private.vendor_identity_liveness l
    set mismatches = l.mismatches + 1,
        updated_at = timezone('utc', now())
    where l.vendor_profile_id = p_vendor_profile_id
    returning l.mismatches into v_mismatches;

    if not found then
      raise exception 'no_liveness_session' using errcode = 'P0002';
    end if;

    -- Two tries are allowed: the first and one retry. Keep this in step with
    -- MAX_IDENTITY_MISMATCHES in packages/db/src/identity-check-run.ts.
    if v_mismatches >= 2 then
      v_status := 'mismatch_final';
    end if;
  end if;

  perform set_config('askalert.vendor_internal', 'on', true);

  update public.vendor_profiles
  set identity_check_status = v_status
  where id = p_vendor_profile_id;

  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  perform set_config('askalert.vendor_internal', 'off', true);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values ('system', 'vendor_identity_checked', 'vendor_profiles', p_vendor_profile_id,
          jsonb_build_object('result', p_result, 'status', v_status, 'mismatches', v_mismatches));

  return v_mismatches;
end;
$$;

revoke all on function public.record_vendor_identity_check(uuid, text) from public, anon, authenticated;
grant execute on function public.record_vendor_identity_check(uuid, text) to service_role;
