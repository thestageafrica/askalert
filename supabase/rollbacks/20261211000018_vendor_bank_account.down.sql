-- Rollback of 20261211000018_vendor_bank_account.sql
create or replace function public.admin_release_payout(
  p_payout_id uuid,
  p_note      text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_p   public.payouts;
  v_vendor_user uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if v_p.status = 'processing' or v_p.status = 'paid' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_p.status);
  end if;
  if v_p.status <> 'pending' then
    raise exception 'payout_not_releasable' using errcode = '22023';
  end if;
  if v_p.frozen then
    raise exception 'payout_frozen' using errcode = '22023',
      detail = 'a dispute is open on this booking';
  end if;
  if v_p.eligible_at is null or v_p.eligible_at > timezone('utc', now()) then
    raise exception 'payout_not_eligible' using errcode = '22023',
      detail = 'the stage that releases this payout has not been reached';
  end if;

  update public.payouts
     set status = 'processing', released_by = v_uid, released_at = timezone('utc', now()),
         release_note = left(coalesce(p_note, ''), 500)
   where id = p_payout_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(v_uid::text, 'admin'), 'payout_released', 'payouts', p_payout_id,
          jsonb_build_object('reference', v_p.reference, 'amount_minor', v_p.amount_minor));

  if v_p.booking_id is not null then
    perform public.booking_write_event(v_p.booking_id, 'payout_released', 'admin', v_p.amount_minor,
      jsonb_build_object('stage', v_p.stage), 'payout_released:' || p_payout_id::text);
  end if;

  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
  if v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'payout.processing',
      jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
      null, 'payout_processing:' || p_payout_id::text, p_payout_id::text, null);
  end if;

  return jsonb_build_object('ok', true, 'status', 'processing', 'reference', v_p.reference);
end;
$$;

create or replace function public.release_due_payouts()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v_p record;
  v_n integer := 0;
  v_vendor_user uuid;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  if s.payout_release_mode <> 'automatic' then
    return 0;
  end if;
  for v_p in
    select * from public.payouts
     where status = 'pending' and not frozen
       and eligible_at is not null and eligible_at <= timezone('utc', now())
     order by eligible_at
     for update skip locked
  loop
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

create or replace function public.admin_list_release_queue(p_state text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select payout_release_mode into v_mode from public.booking_policy_settings where id = 'default';
  return jsonb_build_object(
    'release_mode', v_mode,
    'rows', coalesce((
      select jsonb_agg(row_json order by sort_at) from (
        select
          jsonb_build_object(
            'id', po.id, 'booking_id', po.booking_id, 'stage', po.stage, 'reference', po.reference,
            'amount_minor', po.amount_minor, 'status', po.status, 'frozen', po.frozen,
            'eligible_at', po.eligible_at, 'release_note', po.release_note,
            'failure_reason', po.failure_reason,
            'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
            'state', case
              when po.status in ('processing', 'paid') then po.status
              when po.status = 'failed' then 'failed'
              when po.frozen then 'frozen'
              when po.eligible_at is not null and po.eligible_at <= timezone('utc', now()) then 'ready'
              else 'waiting' end,
            'ledger', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'account', l.account, 'debit_minor', l.debit_minor, 'credit_minor', l.credit_minor,
                       'memo', l.memo) order by l.created_at, l.id)
                from public.ledger_entries l
               where l.payment_id = po.payment_id and l.refund_id is null and l.entry_group_id is not null), '[]'::jsonb)
          ) as row_json,
          coalesce(po.eligible_at, po.created_at) as sort_at
        from public.payouts po
        left join public.vendor_profiles vp on vp.id = po.vendor_profile_id
        where po.status in ('pending', 'processing', 'failed')
          and (p_state is null or p_state = 'all'
               or (p_state = 'ready' and po.status = 'pending' and not po.frozen and po.eligible_at is not null and po.eligible_at <= timezone('utc', now()))
               or (p_state = 'frozen' and po.frozen)
               or (p_state = 'failed' and po.status = 'failed'))
        limit 200
      ) q), '[]'::jsonb));
end;
$$;

drop function if exists public.admin_update_booking_policy(jsonb, text);
alter function public.admin_update_booking_policy_base(jsonb, text) rename to admin_update_booking_policy;
grant execute on function public.admin_update_booking_policy(jsonb, text) to authenticated;

drop function if exists public.admin_decide_bank_review(uuid, boolean, text);
drop function if exists public.admin_list_bank_reviews(text);
drop function if exists public.service_vendor_bank_queue_review(uuid);
drop function if exists public.service_vendor_bank_confirm(uuid, text);
drop function if exists public.service_vendor_bank_get_check(uuid, uuid);
drop function if exists public.service_vendor_bank_record_check(uuid, text, text, text, text, text, numeric);
drop function if exists public.service_vendor_bank_context(uuid);
drop function if exists public.vendor_bank_state();
drop trigger if exists vendor_profiles_guard_subaccount on public.vendor_profiles;
drop function if exists public.vendor_profiles_guard_subaccount();
drop trigger if exists vendor_payout_details_keep_confirmed on public.vendor_payout_details;
drop function if exists public.vendor_payout_details_keep_confirmed();
drop function if exists public.vendor_bank_payouts_paused(uuid);
delete from public.notification_templates where event_key in
  ('vendor_bank_confirmed','vendor_bank_changed','vendor_bank_review','vendor_bank_approved','vendor_bank_rejected');
drop table if exists public.vendor_bank_accounts;
drop table if exists public.vendor_bank_checks;
drop table if exists public.ng_banks;
alter table public.booking_policy_settings drop column if exists bank_change_pause_hours;
