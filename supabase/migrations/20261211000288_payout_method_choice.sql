-- =============================================================================
-- Migration 288: an admin chooses how each payout is paid, by automatic bank transfer or by hand, with a default
-- setting (Manual). A transfer whose outcome is unknown can never be paid by hand, and one vendor payout can never
-- be sent twice.
-- Down: supabase/rollbacks/20261211000288_payout_method_choice.down.sql
-- =============================================================================

alter table public.booking_policy_settings
  add column if not exists default_payout_method text not null default 'manual'
    check (default_payout_method in ('manual', 'automatic'));

-- True from the moment a transfer is handed to the sender until the provider says it did not happen.
alter table public.payouts add column if not exists transfer_unsure boolean not null default false;
update public.payouts set transfer_unsure = true
 where method = 'transfer' and status in ('processing', 'failed')
   and (provider_transfer_id is not null or attempts > definite_failures);

create or replace function public.payouts_mark_unsure()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- Only the sender's claim sets a lease.
  if new.lease_until is not null and new.lease_until is distinct from old.lease_until then
    new.transfer_unsure := true;
  end if;
  return new;
end;
$$;
revoke all on function public.payouts_mark_unsure() from public, anon, authenticated;
create trigger payouts_mark_unsure before update of lease_until on public.payouts
  for each row execute function public.payouts_mark_unsure();

create or replace function public.payout_transfer_maybe_sent(p public.payouts)
returns boolean
language sql stable set search_path = public
as $$
  select p.provider_transfer_id is not null or p.transfer_unsure
      or coalesce(p.lease_until > timezone('utc', now()), false);
$$;

-- What stops automatic payment right now; empty when nothing does. Internal.
create or replace function public.payout_transfer_missing()
returns text[]
language sql stable security definer set search_path = public
as $$
  select array_remove(array[
    case when not s.staged_strategies_enabled then 'transfer_switch' end,
    case when not s.sandbox and not s.flutterwave_hold_confirmed then 'hold_confirmed' end,
    case when not s.sandbox and not s.legal_opinion_on_file then 'legal_opinion' end], null)
    from public.payment_provider_settings s where s.id = 'default';
$$;
revoke all on function public.payout_transfer_missing() from public, anon, authenticated;
grant execute on function public.payout_transfer_missing() to service_role;

create or replace function public.payout_default_route()
returns text
language sql stable security definer set search_path = public
as $$
  select case when (select default_payout_method from public.booking_policy_settings where id = 'default') = 'automatic'
                   and public.payout_transfers_allowed() then 'transfer' else 'manual' end;
$$;
revoke all on function public.payout_default_route() from public, anon, authenticated;
grant execute on function public.payout_default_route() to service_role;

create or replace function public.admin_get_payout_method()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'method', (select default_payout_method from public.booking_policy_settings where id = 'default'),
    'effective', public.payout_default_route(),
    'missing', to_jsonb(public.payout_transfer_missing()));
end;
$$;
revoke all on function public.admin_get_payout_method() from public, anon;
grant execute on function public.admin_get_payout_method() to authenticated, service_role;

create or replace function public.admin_set_payout_method(p_method text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_why text := btrim(coalesce(p_reason, ''));
  v_missing text[] := public.payout_transfer_missing();
  v_before text;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  if p_method is null or p_method not in ('manual', 'automatic') then
    raise exception 'invalid_route' using errcode = '22023';
  end if;
  if char_length(v_why) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_method = 'automatic' and cardinality(v_missing) > 0 then
    raise exception 'automatic_unavailable: %', array_to_string(v_missing, ', ') using errcode = '22023';
  end if;
  select default_payout_method into v_before from public.booking_policy_settings where id = 'default' for update;
  update public.booking_policy_settings set default_payout_method = p_method where id = 'default';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_method_changed', 'booking_policy_settings', null,
          jsonb_build_object('from', v_before, 'to', p_method, 'reason', left(v_why, 500)));
  return jsonb_build_object('ok', true, 'method', p_method);
end;
$$;
revoke all on function public.admin_set_payout_method(text, text) from public, anon;
grant execute on function public.admin_set_payout_method(text, text) to authenticated, service_role;

-- A new payout is a transfer only when automatic is the default and allowed.
do $do$
declare
  v_def text := pg_get_functiondef('public.payouts_choose_method()'::regprocedure);
  v_new text := replace(v_def, 'public.payout_transfers_allowed()', 'public.payout_default_route() = ''transfer''');
begin
  if v_new = v_def then raise exception 'payouts_choose_method did not match'; end if;
  execute v_new;
  -- Paid by hand is recorded as that route.
  v_def := pg_get_functiondef('public.admin_mark_payout_paid_manually(uuid, text, text, integer, text)'::regprocedure);
  v_new := replace(v_def, 'set manual_paid_by = auth.uid(),', 'set method = ''direct_split'', manual_paid_by = auth.uid(),');
  if v_new = v_def then raise exception 'manual payment did not match'; end if;
  execute v_new;
end $do$;

-- Release by the chosen route (null: the default setting). ---------------------------------------
alter function public.admin_release_payout(uuid, text) rename to admin_release_payout_pre288;
revoke all on function public.admin_release_payout_pre288(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_release_payout_pre288(uuid, text) to service_role;
create or replace function public.admin_release_payout(p_payout_id uuid, p_note text default '', p_route text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v_route text;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_route is not null and p_route not in ('transfer', 'manual') then
    raise exception 'invalid_route' using errcode = '22023';
  end if;
  select * into p from public.payouts where id = p_payout_id for update;
  -- Only a payout still waiting changes route; a second press finds it released and changes nothing.
  if p.id is not null and p.status = 'pending' and not p.frozen and not public.payout_is_split(p.id) then
    v_route := coalesce(p_route, public.payout_default_route());
    if v_route = 'transfer' then
      if not public.payout_transfers_allowed() then
        raise exception 'transfer_off' using errcode = '22023';
      end if;
    elsif public.payout_transfer_maybe_sent(p) then
      raise exception 'transfer_unconfirmed' using errcode = '22023';
    end if;
    update public.payouts set method = case v_route when 'transfer' then 'transfer' else 'direct_split' end where id = p.id;
  end if;
  v := public.admin_release_payout_pre288(p_payout_id, p_note);
  return v || jsonb_build_object('route', (select case method when 'transfer' then 'transfer' else 'manual' end
                                             from public.payouts where id = p_payout_id));
end;
$$;
revoke all on function public.admin_release_payout(uuid, text, text) from public, anon;
grant execute on function public.admin_release_payout(uuid, text, text) to authenticated, service_role;

-- Automatic release follows the default; a transfer also needs a verified account, else it waits for an admin.
alter function public.release_due_payouts() rename to release_due_payouts_pre288;
create or replace function public.release_due_payouts()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v_p record;
  v_n integer := 0;
  v_vendor_user uuid;
  v_route text := public.payout_default_route();
begin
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
  end loop;
  return v_n;
end;
$$;
revoke all on function public.release_due_payouts_pre288() from public, anon, authenticated;
revoke all on function public.release_due_payouts() from public, anon, authenticated;
grant execute on function public.release_due_payouts() to service_role;

-- Transfer outcomes. -------------------------------------------------------------------------------
alter function public.service_payout_transfer_result(uuid, text, text, text) rename to service_payout_transfer_result_pre288;
create or replace function public.service_payout_transfer_result(
  p_payout_id uuid, p_outcome text, p_provider_id text default null, p_error_code text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v jsonb;
begin
  if auth.role() is not null and auth.role() <> 'service_role' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into p from public.payouts where id = p_payout_id for update;
  if p.id is not null and p.status = 'processing' then
    if p_outcome = 'definite' then
      update public.payouts set transfer_unsure = false where id = p.id;
    elsif p_outcome = 'unclear' then
      -- With no key or a refused key on the first try, nothing was sent.
      update public.payouts
         set transfer_unsure = not (coalesce(p_error_code, '') in ('provider_auth', 'provider_not_configured')
                                    and p.attempts = p.definite_failures and p.provider_transfer_id is null)
       where id = p.id;
    end if;
  end if;
  v := public.service_payout_transfer_result_pre288(p_payout_id, p_outcome, p_provider_id, p_error_code);
  if p_outcome = 'definite' and p_error_code = 'insufficient_balance' and (v->>'returned_to_ready')::boolean then
    update public.payouts set failure_reason = 'The Flutterwave balance is too low to send it.' where id = p_payout_id;
  end if;
  return v;
end;
$$;
revoke all on function public.service_payout_transfer_result_pre288(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.service_payout_transfer_result(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_result(uuid, text, text, text) to service_role;

alter function public.service_payout_transfer_event(text, text, text) rename to service_payout_transfer_event_pre288;
create or replace function public.service_payout_transfer_event(p_reference text, p_status text, p_provider_id text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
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
      update public.payouts set status = 'processing', released_at = timezone('utc', now()) where id = p.id;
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
$$;
revoke all on function public.service_payout_transfer_event_pre288(text, text, text) from public, anon, authenticated;
revoke all on function public.service_payout_transfer_event(text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_event(text, text, text) to service_role;

-- The queue says which button each card may offer. ------------------------------------------------
alter function public.admin_list_release_queue(text) rename to admin_list_release_queue_pre288;
revoke all on function public.admin_list_release_queue_pre288(text) from public, anon, authenticated;
grant execute on function public.admin_list_release_queue_pre288(text) to service_role;
create or replace function public.admin_list_release_queue(p_state text default 'all')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  -- The older function checks the caller.
  v jsonb := public.admin_list_release_queue_pre288(p_state);
  v_allowed boolean := public.payout_transfers_allowed();
begin
  return v || jsonb_build_object(
    'default_route', public.payout_default_route(),
    'rows', coalesce((
      select jsonb_agg(x.v || jsonb_build_object('transfer_block', case
               when not v_allowed then 'off'
               when not exists (select 1 from public.vendor_bank_accounts a
                                 where a.vendor_profile_id = p.vendor_profile_id and a.name_match = 'match'
                                   and a.confirmed_at is not null and a.transfer_beneficiary_ref is not null) then 'bank'
               when (public.payout_fee_for(coalesce(p.fee_snapshot, public.payout_fee_current_snapshot()),
                       p.amount_minor + p.carried_in_minor + coalesce((
                         select sum(q.amount_minor) from public.payouts q
                          where q.vendor_profile_id = p.vendor_profile_id and q.id <> p.id and q.status = 'pending'
                            and q.below_minimum_at is not null and q.carried_by is null), 0))->>'held')::boolean then 'below_minimum'
             end, 'transfer_unconfirmed', public.payout_transfer_maybe_sent(p)) order by x.n)
        from jsonb_array_elements(v->'rows') with ordinality as x(v, n)
        join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_release_queue(text) from public, anon;
grant execute on function public.admin_list_release_queue(text) to authenticated, service_role;

-- Which route each day's released payouts took (Lagos days). --------------------------------------
create or replace function public.admin_payout_route_counts()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(d) order by d.day desc) from (
      select (o.released_at + interval '1 hour')::date as day,
             count(*) filter (where o.method = 'transfer' and o.manual_reference is null) as by_transfer,
             count(*) filter (where not (o.method = 'transfer' and o.manual_reference is null)) as by_hand
        from public.payouts o
       where o.status in ('processing', 'paid') and o.carried_by is null
         and o.released_at >= timezone('utc', now()) - interval '7 days' and not public.payout_is_split(o.id)
       group by 1) d), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_payout_route_counts() from public, anon;
grant execute on function public.admin_payout_route_counts() to authenticated, service_role;
