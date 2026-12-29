-- Plug Track, part 7 (Prompt 162): how a new account gets its one referrer. A code is checked once and becomes a ticket, a random ID. Only the
-- ticket travels with the sign-up, so the code is in no form data, no address and no log. Everything is off until both Plug switches are on.
-- Down: supabase/rollbacks/20261211000487_plug_attribution.down.sql

create table public.plug_tries (
  key_hash text not null,
  hour     timestamptz not null,
  tries    integer not null default 1,
  primary key (key_hash, hour)
);
alter table public.plug_tries enable row level security;
revoke all on public.plug_tries from public, anon, authenticated, service_role;
create policy plug_tries_none on public.plug_tries using (false) with check (false);

create function public.plug_field_on()
returns boolean language sql stable security definer set search_path = public as $$
  select public.feature_on('plug_enabled') and public.feature_on('plug_referral_code_field');
$$;
create function public.plug_service_only()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
end;
$$;
revoke all on function public.plug_field_on(), public.plug_service_only() from public, anon, authenticated, service_role;

-- Counts a try against each key (already hashed by the caller) and says whether it may go on.
create function public.plug_try(p_people text[], p_network text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_hour timestamptz := date_trunc('hour', timezone('utc', now())); v_ok boolean;
begin
  perform public.plug_service_only();
  delete from public.plug_tries where hour < v_hour - interval '1 day';
  with k as (
    select distinct on (key) key, most from (
      select unnest(p_people) as key, public.usage_setting('plug_tries_hour', 10) as most
      union all select p_network, public.usage_setting('plug_tries_network_hour', 100)) a where coalesce(key, '') <> '' order by key, most
  ), t as (
    insert into public.plug_tries as x (key_hash, hour) select key, v_hour from k order by key
    on conflict (key_hash, hour) do update set tries = x.tries + 1 returning key_hash, tries
  )
  select count(*) > 0 and bool_and(t.tries <= k.most) into v_ok from t join k on k.key = t.key_hash;
  return coalesce(v_ok, false);
end;
$$;

-- What a new person gets, from the settings only, and whether the field shows at all.
create function public.plug_offer()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  if not public.plug_field_on() then return jsonb_build_object('on', false); end if;
  return jsonb_build_object('on', true, 'bonus_minor', public.usage_setting('plug_invitee_bonus', 0));
end;
$$;

-- An opened invite link. The cookie then holds the row's ID, never the code. A link opened earlier stays while its code still works.
create function public.plug_link_open(p_code text, p_current uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.plug_service_only();
  if not public.plug_field_on() then return null; end if;
  v_id := (public.plug_code_find(p_code)).id;
  if v_id is null then return null; end if;
  select id into v_id from public.plug_codes where id in (v_id, p_current) and status = 'ACTIVE' order by id is distinct from p_current limit 1;
  return jsonb_build_object('id', v_id, 'days', public.usage_setting('plug_cookie_days', 30));
end;
$$;
create function public.plug_link_code(p_id uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  return (select public.plug_code_text(id) from public.plug_codes where id = p_id and status = 'ACTIVE' and public.plug_field_on());
end;
$$;

-- A valid code or an opened link, as a ticket. Null for every other case.
create function public.plug_ticket(p_code text, p_id uuid, p_source text, p_mode text)
returns uuid language plpgsql security definer set search_path = public as $$
declare c public.plug_codes; v_ticket uuid;
begin
  perform public.plug_service_only();
  if p_source is null or p_source not in ('TYPED', 'LINK') then raise exception 'source_invalid' using errcode = '22023'; end if;
  if not public.plug_field_on() then return null; end if;
  if p_source = 'TYPED' then c := public.plug_code_find(p_code);
  else select * into c from public.plug_codes where id = p_id and status = 'ACTIVE'; end if;
  if c.id is null then return null; end if;
  insert into public.plug_referrals (referrer_user_id, referrer_mode, code_id, source, mode_of_signup)
  values (c.user_id, c.mode, c.id, p_source, case when p_mode = 'vendor' then 'vendor' else 'buyer' end) returning id into v_ticket;
  return v_ticket;
end;
$$;

create function public.plug_claim(p_user uuid, p_ticket uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.plug_referrals; c public.plug_codes; v_out text;
begin
  select * into r from public.plug_referrals where id = p_ticket and status = 'INVITED' and identity_id is null and created_at > timezone('utc', now()) - interval '1 day' for update;
  if r.id is null or not public.plug_field_on() then return 'invalid'; end if;
  select * into c from public.plug_codes where id = r.code_id;
  v_out := public.plug_attach(p_user, c, r.source, r.mode_of_signup, r.id);
  if v_out <> 'applied' then delete from public.plug_referrals where id = r.id and status = 'INVITED'; end if;
  return v_out;
end;
$$;
revoke all on function public.plug_claim(uuid, uuid) from public, anon, authenticated, service_role;

-- An email sign-up brings its ticket along. Runs after the trigger that makes the profile. A sign-up never fails because of a code.
create function public.plug_sign_up()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_ticket text := new.raw_user_meta_data ->> 'plug_ticket';
begin
  if v_ticket ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then perform public.plug_claim(new.id, v_ticket::uuid); end if;
  return new;
exception when others then
  perform public.ops_alert('plug_sign_up', sqlstate);
  return new;
end;
$$;
revoke all on function public.plug_sign_up() from public, anon, authenticated, service_role;
create trigger on_auth_user_plug after insert on auth.users for each row when (new.raw_user_meta_data ? 'plug_ticket') execute function public.plug_sign_up();

-- The same after a Google sign-up. The answer says nothing about the code.
create function public.my_plug_claim(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  perform public.plug_claim(auth.uid(), p_ticket);
  return jsonb_build_object('ok', true);
end;
$$;

-- "Enter a referral code" under Account: for some days after the sign-up, before the first paid job.
create function public.my_plug_entry()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_until timestamptz; v_has boolean;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.plug_field_on() then return jsonb_build_object('open', false, 'applied', false); end if;
  v_has := exists (select 1 from public.plug_referrals where invitee_user_id = v_uid and status not in ('REJECTED', 'REVERSED'));
  select created_at + make_interval(days => public.usage_setting('plug_late_days', 7)) into v_until from public.profiles where id = v_uid;
  return jsonb_build_object('applied', v_has, 'until', v_until, 'bonus_minor', public.usage_setting('plug_invitee_bonus', 0),
    'open', not exists (select 1 from public.plug_referrals where invitee_user_id = v_uid) and v_until > timezone('utc', now()) and not public.plug_has_paid(v_uid));
end;
$$;
create function public.plug_late_entry(p_user uuid, p_code text)
returns text language plpgsql security definer set search_path = public as $$
declare v_out text;
begin
  perform public.plug_service_only();
  if not public.plug_field_on() then return 'invalid'; end if;
  v_out := public.plug_attach(p_user, public.plug_code_find(p_code), 'LATE_ENTRY',
    case when exists (select 1 from public.vendor_profiles where user_id = p_user) then 'vendor' else 'buyer' end);
  return case v_out when 'applied' then 'applied' when 'not_new' then 'not_usable' when 'too_late' then 'too_late' else 'invalid' end;
end;
$$;

-- After verification only staff can change or remove a referrer. An empty code removes.
create function public.admin_plug_change_referrer(p_invitee uuid, p_code text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.plug_referrals; c public.plug_codes; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('plug_attach:' || p_invitee::text));
  select * into r from public.plug_referrals where invitee_user_id = p_invitee for update;
  if r.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if coalesce(btrim(p_code), '') = '' then
    perform public.plug_reverse(r.id, 'REJECTED', 'staff_removed');
  else
    if r.status in ('REVERSED', 'REJECTED') then raise exception 'already_ended' using errcode = '22023'; end if;
    c := public.plug_code_find(p_code);
    if c.id is null or c.user_id = p_invitee then raise exception 'code_invalid' using errcode = '22023'; end if;
    update public.plug_referrals set referrer_user_id = c.user_id, referrer_mode = c.mode, code_id = c.id where id = r.id;
    perform public.plug_refresh(c.user_id, c.mode);
  end if;
  perform public.plug_refresh(r.referrer_user_id, r.referrer_mode);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plug_referrer_changed', 'plug_referrals', r.id,
          jsonb_build_object('from', r.referrer_user_id, 'to', c.user_id, 'reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.plug_try(text[], text), public.plug_offer(), public.plug_link_open(text, uuid), public.plug_link_code(uuid),
  public.plug_ticket(text, uuid, text, text), public.plug_late_entry(uuid, text) from public, anon, authenticated;
grant execute on function public.plug_try(text[], text), public.plug_offer(), public.plug_link_open(text, uuid), public.plug_link_code(uuid),
  public.plug_ticket(text, uuid, text, text), public.plug_late_entry(uuid, text) to service_role;
revoke all on function public.my_plug_claim(uuid), public.my_plug_entry(), public.admin_plug_change_referrer(uuid, text, text) from public, anon, service_role;
grant execute on function public.my_plug_claim(uuid), public.my_plug_entry(), public.admin_plug_change_referrer(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
