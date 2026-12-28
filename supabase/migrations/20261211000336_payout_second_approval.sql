-- A second person for large payout releases. Off by default. While on, a payout that would pay the vendor the
-- threshold or more moves to "released" only through an approval given by a different super admin or finance.
-- The guard is a trigger on payouts, so it covers every path that can release one.

create table public.payout_approval_settings (
  id text primary key default 'default' check (id = 'default'),
  enabled boolean not null default false,
  threshold_minor bigint not null default 10000000 check (threshold_minor >= 0),
  expiry_hours integer not null default 48 check (expiry_hours between 1 and 720),
  updated_at timestamptz not null default now()
);
insert into public.payout_approval_settings (id) values ('default');

create table public.payout_approvals (
  id uuid primary key default gen_random_uuid(),
  payout_id uuid not null references public.payouts (id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected', 'cancelled', 'expired', 'void')),
  method text not null check (method in ('manual', 'transfer')),
  amount_minor bigint not null,
  fee_minor bigint not null,
  bank_version text not null,
  settlement_state text not null,
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null,
  decided_by uuid,
  decided_at timestamptz,
  reason text check (char_length(reason) <= 500),
  used_at timestamptz,
  check (status not in ('approved', 'rejected') or decided_by is distinct from requested_by)
);
create unique index payout_approvals_one_waiting on public.payout_approvals (payout_id) where status = 'waiting';
create index payout_approvals_payout on public.payout_approvals (payout_id, requested_at desc);

alter table public.payout_approval_settings enable row level security;
alter table public.payout_approvals enable row level security;
revoke all on public.payout_approval_settings, public.payout_approvals from public, anon, authenticated;
grant select, insert, update, delete on public.payout_approval_settings, public.payout_approvals to service_role;
create policy payout_approval_settings_service on public.payout_approval_settings for all to service_role using (true) with check (true);
create policy payout_approvals_service on public.payout_approvals for all to service_role using (true) with check (true);

create function public.payout_approval_bank_version(p_vendor uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select md5(concat_ws('|', bank_code, account_last4, account_name, name_match, subaccount_ref,
                                        transfer_beneficiary_ref, confirmed_at::text))
                     from public.vendor_bank_accounts where vendor_profile_id = p_vendor), 'none');
$$;

create function public.payout_approval_settlement(p_payout_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when public.payout_is_split(o.id) then 'split'
              when public.payout_awaits_settlement(o.payment_id) then 'awaiting' else 'clear' end
         || ':' || coalesce(o.settled_minor::text, '-')
    from public.payouts o where o.id = p_payout_id;
$$;

-- Audit text holds ids only: no name, no amount.
create function public.payout_approval_audit(p_action text, p_approval public.payout_approvals)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'system'), p_action, 'payouts', p_approval.payout_id,
          jsonb_build_object('approval_id', p_approval.id, 'requested_by', p_approval.requested_by, 'decided_by', p_approval.decided_by));
$$;

create function public.payout_approvals_expire()
returns void language plpgsql security definer set search_path = public as $$
declare a public.payout_approvals;
begin
  for a in update public.payout_approvals set status = 'expired', decided_at = now()
            where status = 'waiting' and expires_at <= now() returning * loop
    perform public.payout_approval_audit('payout_approval_expired', a);
  end loop;
end;
$$;

create function public.payout_approval_void(p_approval_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.payout_approvals;
begin
  update public.payout_approvals set status = 'void', reason = p_reason, decided_at = now()
   where id = p_approval_id and status = 'waiting' returning * into a;
  if a.id is not null then perform public.payout_approval_audit('payout_approval_void', a); end if;
end;
$$;

-- The guard. A payout becomes released only below the threshold, or with an unused approval that matches it.
create function public.payouts_second_approval_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s public.payout_approval_settings;
  a public.payout_approvals;
  v_net bigint;
begin
  if new.status not in ('processing', 'paid') or (tg_op = 'UPDATE' and old.status in ('processing', 'paid')) then
    return new;
  end if;
  -- A small payout carried by another is part of that one's release, which is checked with the total.
  if new.carried_by is not null then return new; end if;
  select * into s from public.payout_approval_settings where id = 'default';
  if not s.enabled then return new; end if;
  v_net := new.amount_minor::bigint + new.carried_in_minor - new.payout_fee_minor - new.stamp_duty_minor;
  if v_net < s.threshold_minor then return new; end if;
  -- Set only inside our own functions: a trial that is always rolled back, and recording money a provider
  -- says it has already moved.
  if current_setting('askalert.release_trial', true) = 'on' or current_setting('askalert.money_moved', true) = 'on' then
    return new;
  end if;
  update public.payout_approvals set used_at = now()
   where id = nullif(current_setting('askalert.payout_approval', true), '')::uuid and payout_id = new.id
     and status = 'approved' and used_at is null and decided_by is distinct from requested_by
     and amount_minor = v_net and method = case when new.method = 'transfer' then 'transfer' else 'manual' end
     and bank_version = public.payout_approval_bank_version(new.vendor_profile_id)
  returning * into a;
  if a.id is null then
    raise exception 'second_approval_required' using errcode = 'AA002';
  end if;
  return new;
end;
$$;
create trigger payouts_second_approval before insert or update of status on public.payouts
  for each row execute function public.payouts_second_approval_guard();

create function public.payouts_void_stale_approval()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'pending' or new.frozen or new.amount_minor <> old.amount_minor then
    perform public.payout_approval_void(a.id, case when new.frozen then 'payout_stopped' else 'payout_changed' end)
       from public.payout_approvals a where a.payout_id = new.id and a.status = 'waiting';
  end if;
  return null;
end;
$$;
create trigger payouts_void_approval after update of status, frozen, amount_minor on public.payouts
  for each row execute function public.payouts_void_stale_approval();

create function public.bank_void_stale_approval()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.payout_approval_void(a.id, 'bank_account_changed')
     from public.payout_approvals a join public.payouts o on o.id = a.payout_id
    where o.vendor_profile_id = new.vendor_profile_id and a.status = 'waiting'
      and a.bank_version <> public.payout_approval_bank_version(new.vendor_profile_id);
  return null;
end;
$$;
create trigger vendor_bank_void_approval after insert or update on public.vendor_bank_accounts
  for each row execute function public.bank_void_stale_approval();

-- What releasing now would pay, by which route. Runs the real release, with all its checks, and rolls it back.
create function public.payout_release_trial(p_payout_id uuid, p_note text, p_route text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; v_out jsonb;
begin
  begin
    perform set_config('askalert.release_trial', 'on', true);
    v := public.admin_release_payout_pre336(p_payout_id, p_note, p_route);
    select jsonb_build_object('releases', v->>'status' = 'processing' and v->>'idempotent' is null,
             'amount_minor', public.payout_net_minor(o.id), 'fee_minor', o.payout_fee_minor + o.stamp_duty_minor,
             'method', case when o.method = 'transfer' then 'transfer' else 'manual' end,
             'bank_version', public.payout_approval_bank_version(o.vendor_profile_id),
             'settlement_state', public.payout_approval_settlement(o.id))
      into v_out from public.payouts o where o.id = p_payout_id;
    raise exception using errcode = 'AA001';
  exception when sqlstate 'AA001' then
    null;
  end;
  perform set_config('askalert.release_trial', '', true);
  return v_out;
end;
$$;

alter function public.admin_release_payout(uuid, text, text) rename to admin_release_payout_pre336;
revoke all on function public.admin_release_payout_pre336(uuid, text, text) from public, anon, authenticated;

create function public.admin_release_payout(p_payout_id uuid, p_note text default '', p_route text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.payout_approval_settings;
  a public.payout_approvals;
  t jsonb;
  v_who uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.payout_approval_settings where id = 'default';
  if not s.enabled then
    return public.admin_release_payout_pre336(p_payout_id, p_note, p_route);
  end if;
  perform 1 from public.payouts where id = p_payout_id for update;
  perform public.payout_approvals_expire();
  select * into a from public.payout_approvals where payout_id = p_payout_id and status = 'waiting';
  if a.id is null then
    t := public.payout_release_trial(p_payout_id, p_note, p_route);
    if t is null or not (t->>'releases')::boolean or (t->>'amount_minor')::bigint < s.threshold_minor then
      return public.admin_release_payout_pre336(p_payout_id, p_note, p_route);
    end if;
  end if;
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'second_approval_required' using errcode = '42501';
  end if;
  if a.id is null then
    insert into public.payout_approvals (payout_id, method, amount_minor, fee_minor, bank_version, settlement_state, requested_by, expires_at)
    values (p_payout_id, t->>'method', (t->>'amount_minor')::bigint, (t->>'fee_minor')::bigint, t->>'bank_version',
            t->>'settlement_state', auth.uid(), now() + make_interval(hours => s.expiry_hours))
    returning * into a;
    perform public.payout_approval_audit('payout_approval_requested', a);
    for v_who in select distinct user_id from public.user_roles
                  where role in ('admin_super', 'admin_finance') and status = 'active' and user_id <> auth.uid() loop
      perform public.notify_admins('system', 'A payout needs a second approval', 'Open Payouts and choose Needs approval.',
        'payout', p_payout_id::text, '/payouts/', 'payout_approval:' || a.id::text || ':' || v_who::text,
        'admin', 'info', null, v_who);
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'status', 'waiting_approval', 'approval_id', a.id, 'route', a.method);
end;
$$;

-- A valid authenticator code entered in the last ten minutes. A recovery code does not count.
create function public.totp_entered_recently()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) e
                  where e->>'method' = 'totp' and to_timestamp((e->>'timestamp')::double precision) > now() - interval '10 minutes');
$$;

create function public.admin_approve_payout(p_approval_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.payout_approvals;
  o public.payouts;
  t jsonb;
  v jsonb;
  v_changed text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into a from public.payout_approvals where id = p_approval_id;
  if a.id is null then raise exception 'approval_not_found' using errcode = 'P0002'; end if;
  select * into o from public.payouts where id = a.payout_id for update;
  perform public.payout_approvals_expire();
  select * into a from public.payout_approvals where id = p_approval_id for update;
  if a.status <> 'waiting' then return jsonb_build_object('ok', false, 'code', a.status); end if;
  if a.requested_by = auth.uid() then raise exception 'own_request' using errcode = '42501'; end if;
  if not public.totp_entered_recently() then raise exception 'fresh_code_required' using errcode = '42501'; end if;
  if o.status <> 'pending' or o.frozen then
    v_changed := case when o.frozen then 'payout_stopped' else 'payout_changed' end;
  elsif a.bank_version <> public.payout_approval_bank_version(o.vendor_profile_id) then
    v_changed := 'bank_account_changed';
  elsif a.settlement_state <> public.payout_approval_settlement(o.id) then
    v_changed := 'settlement_changed';
  else
    t := public.payout_release_trial(o.id, o.release_note, a.method);
    if t is null or not (t->>'releases')::boolean or (t->>'amount_minor')::bigint <> a.amount_minor then
      v_changed := 'amount_changed';
    elsif t->>'method' <> a.method then
      v_changed := 'method_changed';
    end if;
  end if;
  if v_changed is not null then
    perform public.payout_approval_void(a.id, v_changed);
    return jsonb_build_object('ok', false, 'code', 'void', 'reason', v_changed);
  end if;
  update public.payout_approvals set status = 'approved', decided_by = auth.uid(), decided_at = now()
   where id = a.id returning * into a;
  perform set_config('askalert.payout_approval', a.id::text, true);
  v := public.admin_release_payout_pre336(a.payout_id, '', a.method);
  perform set_config('askalert.payout_approval', '', true);
  perform public.payout_approval_audit('payout_approval_approved', a);
  return v || jsonb_build_object('ok', true);
end;
$$;

create function public.admin_reject_payout_approval(p_approval_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.payout_approvals;
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  perform public.payout_approvals_expire();
  select * into a from public.payout_approvals where id = p_approval_id for update;
  if a.id is null then raise exception 'approval_not_found' using errcode = 'P0002'; end if;
  if a.status <> 'waiting' then return jsonb_build_object('ok', false, 'code', a.status); end if;
  if a.requested_by = auth.uid() then raise exception 'own_request' using errcode = '42501'; end if;
  update public.payout_approvals set status = 'rejected', decided_by = auth.uid(), decided_at = now(), reason = left(btrim(p_reason), 500)
   where id = a.id returning * into a;
  perform public.payout_approval_audit('payout_approval_rejected', a);
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_cancel_payout_approval(p_approval_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.payout_approvals;
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  perform public.payout_approvals_expire();
  select * into a from public.payout_approvals where id = p_approval_id for update;
  if a.id is null then raise exception 'approval_not_found' using errcode = 'P0002'; end if;
  if a.requested_by <> auth.uid() and not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if a.status <> 'waiting' then return jsonb_build_object('ok', false, 'code', a.status); end if;
  update public.payout_approvals set status = 'cancelled', decided_by = auth.uid(), decided_at = now()
   where id = a.id returning * into a;
  perform public.payout_approval_audit('payout_approval_cancelled', a);
  return jsonb_build_object('ok', true);
end;
$$;

-- The settings, and the requests and their trail for the payouts asked about (or every one still waiting).
create function public.admin_payout_approvals(p_payout_ids uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.payout_approval_settings;
  v_may boolean;
  v_super boolean;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  perform public.payout_approvals_expire();
  select * into s from public.payout_approval_settings where id = 'default';
  v_may := public.has_admin_role(array['admin_super', 'admin_finance']);
  v_super := public.has_admin_role(array['admin_super']);
  return jsonb_build_object(
    'enabled', s.enabled, 'threshold_minor', s.threshold_minor, 'expiry_hours', s.expiry_hours,
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'payout_id', a.payout_id, 'status', a.status, 'method', a.method,
               'amount_minor', a.amount_minor, 'fee_minor', a.fee_minor,
               'requested_by', public.admin_person_name(a.requested_by), 'requested_at', a.requested_at, 'expires_at', a.expires_at,
               'decided_by', public.admin_person_name(a.decided_by), 'decided_at', a.decided_at, 'reason', a.reason,
               'vendor_code', v.public_code, 'settlement_state', split_part(a.settlement_state, ':', 1),
               'bank_verified', coalesce(b.name_match = 'match' and b.confirmed_at is not null, false),
               'account_last4', b.account_last4,
               'mine', a.requested_by = auth.uid(),
               'can_approve', a.status = 'waiting' and v_may and a.requested_by <> auth.uid(),
               'can_cancel', a.status = 'waiting' and v_may and (a.requested_by = auth.uid() or v_super))
             order by a.requested_at desc)
        from public.payout_approvals a
        join public.payouts o on o.id = a.payout_id
        left join public.vendor_profiles v on v.id = o.vendor_profile_id
        left join public.vendor_bank_accounts b on b.vendor_profile_id = o.vendor_profile_id
       where case when p_payout_ids is null then a.status = 'waiting' else a.payout_id = any (p_payout_ids) end), '[]'::jsonb));
end;
$$;

create function public.admin_set_payout_approval_settings(p_enabled boolean, p_threshold_minor bigint, p_expiry_hours integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_old public.payout_approval_settings;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  if p_enabled is null or p_threshold_minor is null or p_threshold_minor < 0 or p_expiry_hours is null or p_expiry_hours not between 1 and 720 then
    raise exception 'out_of_bounds' using errcode = '22023';
  end if;
  select * into v_old from public.payout_approval_settings where id = 'default' for update;
  if (v_old.enabled, v_old.threshold_minor, v_old.expiry_hours) = (p_enabled, p_threshold_minor, p_expiry_hours) then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;
  update public.payout_approval_settings
     set enabled = p_enabled, threshold_minor = p_threshold_minor, expiry_hours = p_expiry_hours, updated_at = now()
   where id = 'default';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_approval_settings_changed', 'payout_approval_settings', null,
          jsonb_build_object('before', to_jsonb(v_old) - 'updated_at' - 'id', 'enabled', p_enabled,
            'threshold_minor', p_threshold_minor, 'expiry_hours', p_expiry_hours, 'reason', left(btrim(p_reason), 200)));
  perform public.notify_admins('system', 'Second approval settings changed', 'Open Payouts to see the current settings.',
    'payout_approval_settings', 'default', '/payouts/', 'payout_approval_settings:' || gen_random_uuid()::text,
    'role', 'warn', 'admin_super', null);
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;

revoke all on function public.payout_approval_bank_version(uuid), public.payout_approval_settlement(uuid),
  public.payout_approval_audit(text, public.payout_approvals), public.payout_approvals_expire(),
  public.payout_approval_void(uuid, text), public.payouts_second_approval_guard(), public.payouts_void_stale_approval(),
  public.bank_void_stale_approval(), public.payout_release_trial(uuid, text, text), public.totp_entered_recently()
  from public, anon, authenticated;
grant execute on function public.payout_approval_bank_version(uuid), public.payout_approval_settlement(uuid),
  public.payout_approvals_expire(), public.payout_approval_void(uuid, text), public.totp_entered_recently() to service_role;
revoke all on function public.admin_release_payout(uuid, text, text), public.admin_approve_payout(uuid),
  public.admin_reject_payout_approval(uuid, text), public.admin_cancel_payout_approval(uuid),
  public.admin_payout_approvals(uuid[]), public.admin_set_payout_approval_settings(boolean, bigint, integer, text)
  from public, anon;
grant execute on function public.admin_release_payout(uuid, text, text), public.admin_approve_payout(uuid),
  public.admin_reject_payout_approval(uuid, text), public.admin_cancel_payout_approval(uuid),
  public.admin_payout_approvals(uuid[]), public.admin_set_payout_approval_settings(boolean, bigint, integer, text)
  to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.release_due_payouts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.booking_policy_settings;
  v_p record;
  v_n integer := 0;
  v_vendor_user uuid;
  v_route text := public.payout_default_route();
begin
  perform public.payout_approvals_expire();
  select * into s from public.booking_policy_settings where id = 'default';
  if s.payout_release_mode <> 'automatic' then
    return 0;
  end if;
  for v_p in
    select * from public.payouts
     where status = 'pending' and not frozen and not public.payout_awaits_settlement(payment_id) and failure_reason is null
       and not public.vendor_bank_payouts_paused(vendor_profile_id)
       and eligible_at is not null and eligible_at <= timezone('utc', now())
     order by eligible_at
     for update skip locked
  loop
    begin
    if not public.payout_is_split(v_p.id) then
      if v_route = 'transfer' and not exists (
           select 1 from public.vendor_bank_accounts a
            where a.vendor_profile_id = v_p.vendor_profile_id and a.name_match = 'match'
              and a.confirmed_at is not null and a.transfer_beneficiary_ref is not null) then
        continue;
      end if;
      if v_route = 'manual' and (v_p.transfer_unsure or v_p.provider_transfer_id is not null) then
        continue;
      end if;
      update public.payouts set method = case v_route when 'transfer' then 'transfer' else 'direct_split' end where id = v_p.id;
    end if;
    if not public.payout_fee_apply(v_p.id) then continue; end if;
    update public.payouts
       set status = 'processing', released_at = timezone('utc', now()), release_note = 'automatic'
     where id = v_p.id;
    if v_p.booking_id is not null then
      perform public.booking_write_event(v_p.booking_id, 'payout_released', 'system', v_p.amount_minor,
        jsonb_build_object('stage', v_p.stage), 'payout_released:' || v_p.id::text);
    end if;
    select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
    if v_vendor_user is not null then
      perform public.notify(v_vendor_user::text, 'vendor', 'payout.processing',
        jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
        null, 'payout_processing:' || v_p.id::text, v_p.id::text, null);
    end if;
    v_n := v_n + 1;
    exception when sqlstate 'AA002' then
      null;
    end;
  end loop;
  return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.service_payout_transfer_event(p_reference text, p_status text, p_provider_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payouts;
begin
  if auth.role() is not null and auth.role() <> 'service_role' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into p from public.payouts where reference = regexp_replace(coalesce(p_reference, ''), '-a[0-9]+$', '') for update;
  -- The money moved although this payout was no longer waiting for an answer: record it, so nobody pays again.
  if p.id is not null and upper(coalesce(p_status, '')) in ('SUCCESSFUL', 'SUCCESS', 'COMPLETED') then
    if p.status in ('pending', 'failed') then
      update public.payouts set status = 'pending', failure_reason = null, method = 'transfer' where id = p.id;
      perform public.payout_fee_apply(p.id);
      perform set_config('askalert.money_moved', 'on', true);
      update public.payouts set status = 'processing', released_at = timezone('utc', now()) where id = p.id;
      perform set_config('askalert.money_moved', '', true);
      return public.service_mark_payout_paid(p.id, p_provider_id);
    end if;
    if p.status = 'cancelled' or (p.status = 'paid' and p.manual_reference is not null) then
      perform public.notify_admins(
        'system', 'A vendor may have been paid twice',
        'Flutterwave reports a transfer succeeded for a payout that was paid by hand or cancelled. Check the statement.',
        'payout', p.id::text, '/admin/payments/',
        'payout_double:' || p.id::text, 'all', null, 'admin_operations');
      return jsonb_build_object('ok', true, 'alert', 'check_double_payment');
    end if;
  end if;
  return public.service_payout_transfer_event_pre288(p_reference, p_status, p_provider_id);
end;
$function$;

notify pgrst, 'reload schema';
