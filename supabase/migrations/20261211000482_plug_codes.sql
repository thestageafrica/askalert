-- Plug Track, part 2: invite codes. A code is worked out from its row and the secret of 481, so its owner can always see it and it is
-- stored nowhere; the table holds a hash to find it by. Down: supabase/rollbacks/20261211000482_plug_codes.down.sql

create table public.plug_codes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  -- The track of its owner that new friends count on.
  mode       text not null check (mode in ('buyer', 'vendor')),
  code_hash  text not null unique,
  code_hint  text not null check (length(code_hint) = 2),
  status     text not null default 'ACTIVE' check (status in ('ACTIVE', 'REVOKED')),
  created_at timestamptz not null default timezone('utc', now()),
  revoked_at timestamptz,
  check ((status = 'REVOKED') = (revoked_at is not null))
);
create unique index plug_codes_one_active on public.plug_codes (user_id) where status = 'ACTIVE';
create index plug_codes_user_idx on public.plug_codes (user_id, created_at desc);
alter table public.plug_codes enable row level security;
revoke all on public.plug_codes from public, anon, authenticated;
revoke insert, update, delete, truncate on public.plug_codes from service_role;
create policy plug_codes_service on public.plug_codes for select to service_role using (true);

-- What was typed, as a code: capitals, no spaces or dashes. Null when it cannot be one.
create function public.plug_code_clean(p_text text)
returns text language sql immutable set search_path = public as $$
  select case when x ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$' then x end from (select upper(regexp_replace(left(coalesce(p_text, ''), 40), '[\s\-_]+', '', 'g')) as x) t;
$$;
create function public.plug_code_text(p_id uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_code text := ''; v_bytes bytea; v_round integer := 0;
begin
  while length(v_code) < 8 loop
    v_bytes := decode(public.plug_hash('code' || v_round, p_id::text), 'hex');
    for i in 0..31 loop
      exit when length(v_code) = 8;
      -- 248 is 8 times 31: a byte above it would make some letters more likely.
      continue when get_byte(v_bytes, i) >= 248;
      v_code := v_code || substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', get_byte(v_bytes, i) % 31 + 1, 1);
    end loop;
    v_round := v_round + 1;
  end loop;
  return v_code;
end;
$$;
-- The code in use, by what was typed. Unknown, revoked and badly formed all give nothing.
create function public.plug_code_find(p_text text)
returns public.plug_codes language sql stable security definer set search_path = public as $$
  select * from public.plug_codes where code_hash = public.plug_hash('lookup', coalesce(public.plug_code_clean(p_text), 'none')) and status = 'ACTIVE';
$$;
create function public.plug_code_make(p_user uuid, p_mode text)
returns public.plug_codes language plpgsql security definer set search_path = public as $$
declare c public.plug_codes; v_id uuid; v_code text;
begin
  loop
    v_id := gen_random_uuid();
    v_code := public.plug_code_text(v_id);
    insert into public.plug_codes (id, user_id, mode, code_hash, code_hint) values (v_id, p_user, p_mode, public.plug_hash('lookup', v_code), right(v_code, 2))
    on conflict (code_hash) do nothing returning * into c;
    if c.id is not null then return c; end if;
  end loop;
end;
$$;
revoke all on function public.plug_code_clean(text), public.plug_code_text(uuid), public.plug_code_find(text), public.plug_code_make(uuid, text)
  from public, anon, authenticated, service_role;

create function public.plug_caller(p_mode text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if not public.feature_on('plug_enabled') then raise exception 'plug_off' using errcode = '42501'; end if;
  if p_mode = 'vendor' and not exists (select 1 from public.vendor_profiles where user_id = v_uid) then
    raise exception 'not_a_vendor' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;
revoke all on function public.plug_caller(text) from public, anon, authenticated, service_role;

create function public.plug_code_json(c public.plug_codes)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', public.plug_code_text(c.id), 'mode', c.mode, 'created_at', c.created_at);
$$;
revoke all on function public.plug_code_json(public.plug_codes) from public, anon, authenticated, service_role;

-- The caller's own code, made the first time it is asked for. A person invites only once their own number is verified.
create function public.my_plug_code(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.plug_caller(p_mode); c public.plug_codes;
begin
  if not exists (select 1 from public.verified_phones where user_id = v_uid and released_at is null) then
    return jsonb_build_object('code', null, 'need', 'verify');
  end if;
  perform pg_advisory_xact_lock(hashtext('plug_code:' || v_uid::text));
  select * into c from public.plug_codes where user_id = v_uid and status = 'ACTIVE';
  if c.id is null then c := public.plug_code_make(v_uid, p_mode); end if;
  return public.plug_code_json(c);
end;
$$;

-- A new code. The old one stops working at once; friends who already joined with it still count.
create function public.plug_regenerate_code(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.plug_caller(p_mode); v_now timestamptz := timezone('utc', now()); v_mode text;
begin
  perform pg_advisory_xact_lock(hashtext('plug_code:' || v_uid::text));
  update public.plug_codes set status = 'REVOKED', revoked_at = v_now where user_id = v_uid and status = 'ACTIVE' returning mode into v_mode;
  if v_mode is null then raise exception 'no_code' using errcode = 'P0002'; end if;
  if (select count(*) from public.plug_codes where user_id = v_uid and revoked_at > v_now - interval '1 day') > public.usage_setting('plug_new_codes_day', 3) then
    raise exception 'rate_limited' using errcode = '22023';
  end if;
  return public.plug_code_json(public.plug_code_make(v_uid, v_mode));
end;
$$;

-- Which of the caller's two tracks new friends count on.
create function public.plug_set_track(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.plug_caller(p_mode); c public.plug_codes;
begin
  update public.plug_codes set mode = p_mode where user_id = v_uid and status = 'ACTIVE' returning * into c;
  if c.id is null then raise exception 'no_code' using errcode = 'P0002'; end if;
  return public.plug_code_json(c);
end;
$$;
revoke all on function public.my_plug_code(text), public.plug_regenerate_code(text), public.plug_set_track(text) from public, anon, service_role;
grant execute on function public.my_plug_code(text), public.plug_regenerate_code(text), public.plug_set_track(text) to authenticated;

-- An account that is going away stops inviting.
create function public.plug_account_deleted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.plug_codes set status = 'REVOKED', revoked_at = timezone('utc', now()) where user_id = new.id and status = 'ACTIVE';
  if new.deleted_at is not null then
    update public.plug_invitee_identity_seen set first_user_id = null where first_user_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.plug_account_deleted() from public, anon, authenticated, service_role;
create trigger profiles_plug_deleted after update of deletion_requested_at, deleted_at on public.profiles
  for each row when (new.deletion_requested_at is not null or new.deleted_at is not null) execute function public.plug_account_deleted();

notify pgrst, 'reload schema';
