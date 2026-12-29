-- Rollback of 20261211000448_whole_payout_approval.sql: the second-person limit looks at each part on its own again.

CREATE OR REPLACE FUNCTION public.payouts_second_approval_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.payout_release_trial(p_payout_id uuid, p_note text, p_route text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_release_payout(p_payout_id uuid, p_note text DEFAULT ''::text, p_route text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_payout_approvals(p_payout_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_release_queue(p_state text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- The older function checks the caller.
  v jsonb := public.admin_list_release_queue_pre288(p_state);
  v_allowed boolean := public.payout_transfers_allowed();
begin
  return v || jsonb_build_object(
    'default_route', public.payout_default_route(),
    'rows', coalesce((
      select jsonb_agg(x.v || jsonb_build_object('vendor_profile_id', p.vendor_profile_id, 'transfer_block', case
               when not v_allowed then 'off'
               when not exists (select 1 from public.vendor_bank_accounts a
                                 where a.vendor_profile_id = p.vendor_profile_id and a.name_match = 'match'
                                   and a.confirmed_at is not null and a.transfer_beneficiary_ref is not null) then 'bank'
               when (public.payout_fee_for(coalesce(p.fee_snapshot, public.payout_fee_current_snapshot()),
                       p.amount_minor + p.carried_in_minor + coalesce((
                         select sum(q.amount_minor) from public.payouts q
                          where q.vendor_profile_id = p.vendor_profile_id and q.id <> p.id and q.status = 'pending'
                            and q.below_minimum_at is not null and q.carried_by is null), 0))->>'held')::boolean then 'below_minimum'
             end, 'transfer_unconfirmed', public.payout_transfer_maybe_sent(p),
               'part_no', p.stage_no, 'part_count', p.stage_count, 'part_name', p.stage_name) order by x.n)
        from jsonb_array_elements(v->'rows') with ordinality as x(v, n)
        join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb));
end;
$function$;

drop function if exists public.payout_whole_minor(public.payouts);
