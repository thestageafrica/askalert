-- Undo 330: every key locks at eight again.
drop function if exists public.auth_throttle_begin(text[], boolean, text[]);

-- One attempt is counted before the password is checked, so parallel guesses cannot slip past.
-- Eight failures lock every key named for 15 minutes; after three a CAPTCHA is needed.
create or replace function public.auth_throttle_begin(p_keys text[], p_captcha_ok boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_worst integer;
  v_locked timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.auth_throttle (key_hash) select distinct k from unnest(p_keys) k order by 1 on conflict (key_hash) do nothing;
  perform 1 from public.auth_throttle t where t.key_hash = any (p_keys) order by t.key_hash for update;
  -- Old failures are forgotten once a quiet quarter hour has passed and no lock is running.
  update public.auth_throttle set failures = 0, locked_until = null
   where key_hash = any (p_keys) and last_failure_at < v_now - interval '15 minutes'
     and coalesce(locked_until, '-infinity') < v_now;
  select max(failures), max(locked_until) into v_worst, v_locked from public.auth_throttle where key_hash = any (p_keys);
  if v_locked > v_now then
    return jsonb_build_object('status', 'locked');
  end if;
  if v_worst >= 3 and not coalesce(p_captcha_ok, false) then
    return jsonb_build_object('status', 'captcha');
  end if;
  update public.auth_throttle
     set failures = failures + 1, last_failure_at = v_now,
         locked_until = case when failures + 1 >= 8 then v_now + interval '15 minutes' end
   where key_hash = any (p_keys);
  return jsonb_build_object('status', 'ok', 'delay_ms', least(v_worst * 500, 4000));
end;
$$;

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
         locked_until = case when failures - 1 >= 8 then locked_until end
   where key_hash = any (p_refund);
end;
$$;
revoke all on function public.auth_throttle_begin(text[], boolean) from public, anon, authenticated;
grant execute on function public.auth_throttle_begin(text[], boolean) to service_role;

alter table public.auth_throttle drop column if exists window_started_at;

notify pgrst, 'reload schema';
