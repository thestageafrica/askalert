-- Staged payout wording: a copy switch a super admin flips in the admin app, with no code change and no redeploy.
--
-- It changes WORDING ONLY. It does not turn staged payouts on. The payment switches stay where they are
-- (payment_provider_settings, and the ESCROW_* secrets); nothing in this migration reads or writes them.
--
-- Storage follows the existing pattern: one row in app_settings (key staged_wording_enabled, a JSON boolean, default false).
-- app_settings has select-only grants and no write policy, so nobody writes it directly. The only write path is
-- set_staged_wording(), which checks the caller is a super admin and writes one audit row.

insert into public.app_settings (key, value)
values ('staged_wording_enabled', 'false'::jsonb)
on conflict (key) do nothing;

-- Nobody writes app_settings directly. RLS already has no write policy, so a direct update only ever changed zero rows; this makes it
-- a hard permission error as well. Nothing in the apps writes this table with a person's login (the setters below are definer
-- functions, and the service role keeps its own grants).
revoke insert, update, delete, truncate on public.app_settings from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. The audit row: who, which switch, old value, new value, when. Nothing else.
-- ---------------------------------------------------------------------------
create table if not exists public.global_switch_audit (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null,
  key text not null,
  old_value boolean,
  new_value boolean not null,
  changed_at timestamptz not null default timezone('utc', now())
);

create index if not exists global_switch_audit_key_idx on public.global_switch_audit (key, changed_at desc);

alter table public.global_switch_audit enable row level security;

drop policy if exists global_switch_audit_admin_read on public.global_switch_audit;
create policy global_switch_audit_admin_read on public.global_switch_audit
  for select to authenticated
  using (public.is_admin());

revoke all on public.global_switch_audit from public, anon, authenticated;
grant select on public.global_switch_audit to authenticated;
grant select on public.global_switch_audit to service_role;

create or replace function public.global_switch_audit_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'global_switch_audit is append only' using errcode = '42501';
end;
$$;

drop trigger if exists global_switch_audit_no_change on public.global_switch_audit;
create trigger global_switch_audit_no_change
  before update or delete on public.global_switch_audit
  for each row execute function public.global_switch_audit_append_only();

-- ---------------------------------------------------------------------------
-- 2. The one writer. Not callable by anyone; the two public setters call it after their own role check.
-- ---------------------------------------------------------------------------
create or replace function public.global_switch_write(p_key text, p_value boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old boolean;
begin
  select case when jsonb_typeof(s.value) = 'boolean' then (s.value #>> '{}')::boolean end
    into v_old
    from public.app_settings s
   where s.key = p_key;

  insert into public.app_settings (key, value)
  values (p_key, to_jsonb(p_value))
  on conflict (key) do update set value = excluded.value;

  if v_old is not distinct from p_value then
    return false;
  end if;

  insert into public.global_switch_audit (actor, key, old_value, new_value)
  values (auth.uid(), p_key, v_old, p_value);
  return true;
end;
$$;

revoke all on function public.global_switch_write(text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The setter. Super admin only, checked here on the server.
-- ---------------------------------------------------------------------------
create or replace function public.set_staged_wording(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_enabled is null then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  perform public.global_switch_write('staged_wording_enabled', p_enabled);
end;
$$;

revoke all on function public.set_staged_wording(boolean) from public, anon;
grant execute on function public.set_staged_wording(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. What the public site may ask: the boolean, and nothing else.
-- ---------------------------------------------------------------------------
create or replace function public.public_staged_wording_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select (s.value #>> '{}')::boolean
       from public.app_settings s
      where s.key = 'staged_wording_enabled'
        and jsonb_typeof(s.value) = 'boolean'),
    false);
$$;

revoke all on function public.public_staged_wording_enabled() from public;
grant execute on function public.public_staged_wording_enabled() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. What the Edge functions read at send time (service role only): every global switch, defaulted.
--    Staged wording defaults to off. A quiet-hours switch defaults to on, which is today's behaviour.
-- ---------------------------------------------------------------------------
create or replace function public.global_switches_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_staged boolean;
  v_wa boolean;
  v_push boolean;
  v_email boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'staged_wording_enabled' and jsonb_typeof(value) = 'boolean'), false) into v_staged;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_whatsapp' and jsonb_typeof(value) = 'boolean'), true) into v_wa;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_push' and jsonb_typeof(value) = 'boolean'), true) into v_push;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_email' and jsonb_typeof(value) = 'boolean'), true) into v_email;

  return jsonb_build_object(
    'staged_wording', v_staged,
    'quiet_hours_whatsapp', v_wa,
    'quiet_hours_push', v_push,
    'quiet_hours_email', v_email
  );
end;
$$;

revoke all on function public.global_switches_get() from public, anon, authenticated;
grant execute on function public.global_switches_get() to service_role;

-- ---------------------------------------------------------------------------
-- 6. The admin card: state, who last changed it, when. Any admin may read; only a super admin may change.
-- ---------------------------------------------------------------------------
create or replace function public.admin_global_switch_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_key text;
  v_default boolean;
  v_value boolean;
  v_by text;
  v_at timestamptz;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  for v_key, v_default in
    select * from (values
      ('staged_wording_enabled', false),
      ('quiet_hours_whatsapp', true),
      ('quiet_hours_push', true),
      ('quiet_hours_email', true)
    ) as t(k, d)
  loop
    select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = v_key and jsonb_typeof(value) = 'boolean'), v_default)
      into v_value;
    select coalesce(nullif(p.display_name, ''), u.email::text), a.changed_at
      into v_by, v_at
      from public.global_switch_audit a
      left join public.profiles p on p.id = a.actor
      left join auth.users u on u.id = a.actor
     where a.key = v_key
     order by a.changed_at desc
     limit 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'key', v_key, 'enabled', v_value, 'changed_by', v_by, 'changed_at', v_at));
    v_by := null;
    v_at := null;
  end loop;

  return v_out;
end;
$$;

revoke all on function public.admin_global_switch_status() from public, anon;
grant execute on function public.admin_global_switch_status() to authenticated;
