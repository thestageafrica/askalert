-- The sign-in lock is for a person or a device: eight failures, 15 minutes. A network address is often
-- shared by many people on a mobile network, so it has its own, much higher limit: 60 failures an hour.
alter table public.auth_throttle add column if not exists window_started_at timestamptz;

drop function if exists public.auth_throttle_begin(text[], boolean);
create or replace function public.auth_throttle_begin(p_keys text[], p_captcha_ok boolean default false, p_shared text[] default '{}')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_shared text[] := coalesce(p_shared, '{}');
  v_all text[] := p_keys || coalesce(p_shared, '{}');
  v_worst integer;
  v_own integer;
  v_locked timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.auth_throttle (key_hash) select distinct k from unnest(v_all) k order by 1 on conflict (key_hash) do nothing;
  perform 1 from public.auth_throttle t where t.key_hash = any (v_all) order by t.key_hash for update;
  -- A person's or device's failures are forgotten once a quiet quarter hour has passed and no lock is running.
  update public.auth_throttle set failures = 0, locked_until = null
   where key_hash = any (p_keys) and last_failure_at < v_now - interval '15 minutes'
     and coalesce(locked_until, '-infinity') < v_now;
  -- A shared address is counted by the hour, however busy it is.
  update public.auth_throttle set failures = 0, locked_until = null, window_started_at = v_now
   where key_hash = any (v_shared) and (window_started_at is null or window_started_at <= v_now - interval '1 hour');
  select max(failures), max(locked_until), max(failures) filter (where key_hash = any (p_keys))
    into v_worst, v_locked, v_own from public.auth_throttle where key_hash = any (v_all);
  if v_locked > v_now then
    return jsonb_build_object('status', 'locked');
  end if;
  if v_worst >= 3 and not coalesce(p_captcha_ok, false) then
    return jsonb_build_object('status', 'captcha');
  end if;
  update public.auth_throttle
     set failures = failures + 1, last_failure_at = v_now,
         locked_until = case
           when key_hash = any (v_shared) then case when failures + 1 >= 60 then window_started_at + interval '1 hour' end
           when failures + 1 >= 8 then v_now + interval '15 minutes' end
   where key_hash = any (v_all);
  return jsonb_build_object('status', 'ok', 'delay_ms', least(coalesce(v_own, 0) * 500, 4000));
end;
$$;
revoke all on function public.auth_throttle_begin(text[], boolean, text[]) from public, anon, authenticated;
grant execute on function public.auth_throttle_begin(text[], boolean, text[]) to service_role;

-- A correct password clears the person's own counters; a shared address only gets its own attempt back.
create or replace function public.auth_throttle_success(p_clear text[], p_refund text[] default '{}')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  delete from public.auth_throttle where key_hash = any (p_clear);
  update public.auth_throttle set failures = greatest(failures - 1, 0),
         locked_until = case when failures - 1 >= 60 then locked_until end
   where key_hash = any (p_refund);
end;
$$;

notify pgrst, 'reload schema';
