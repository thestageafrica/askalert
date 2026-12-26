-- =============================================================================
-- Migration 289: every payout says how it was paid and who handled it. Staff names are read by admins only.
-- Reconciliation no longer calls a payout paid by hand "matched" without a recorded provider settlement.
-- Down: supabase/rollbacks/20261211000289_payout_handling_record.down.sql
-- =============================================================================

alter table public.payouts
  add column if not exists handled_method text check (handled_method in ('manual', 'automatic')),
  add column if not exists handled_by uuid,
  add column if not exists handled_by_schedule boolean not null default false,
  add column if not exists handled_at timestamptz;

-- Backfill, as far as the columns and the audit log say. What they do not say stays empty ("Not recorded").
with released as (
  select distinct on (a.record_id) a.record_id, a.actor, a.created_at
    from public.audit_log a
   where a.table_name = 'payouts' and a.action = 'payout_released'
   order by a.record_id, a.created_at desc
), known as (
  select o.id,
         case
           when o.manual_reference is not null then 'manual'
           when o.method = 'transfer' and (o.released_at is not null or o.provider_transfer_id is not null or o.provider_ref is not null)
             then 'automatic'
           when o.method = 'direct_split' and o.status = 'processing' then 'manual'
         end as method,
         coalesce(o.release_note = 'automatic' and o.released_by is null and o.manual_paid_by is null, false) as scheduled,
         coalesce(o.manual_paid_by, o.released_by,
                  case when o.release_note is distinct from 'automatic' and r.actor ~ '^[0-9a-f-]{36}$' then r.actor::uuid end) as by_id,
         coalesce(case when o.manual_reference is not null then o.paid_at end, o.released_at, r.created_at) as at
    from public.payouts o
    left join released r on r.record_id = o.id
   where o.status in ('processing', 'paid', 'failed')
)
update public.payouts p
   set handled_method = k.method, handled_by = k.by_id, handled_by_schedule = k.scheduled, handled_at = k.at
  from known k
 where k.id = p.id;

create or replace function public.payouts_record_handling()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.manual_reference is not null and new.manual_reference is distinct from old.manual_reference then
    new.handled_method := 'manual';
    new.handled_by := new.manual_paid_by;
    new.handled_by_schedule := false;
    new.handled_at := timezone('utc', now());
  elsif new.status = 'processing' and old.status is distinct from 'processing' then
    new.handled_method := case when new.method = 'transfer' then 'automatic' else 'manual' end;
    new.handled_at := coalesce(new.released_at, timezone('utc', now()));
    if new.release_note = 'automatic' and auth.uid() is null then
      new.handled_by := null;
      new.handled_by_schedule := true;
    elsif new.released_by is not null then
      new.handled_by := new.released_by;
      new.handled_by_schedule := false;
    end if;
    -- Neither: the provider confirmed an earlier send, so the person who released it stays.
  end if;
  return new;
end;
$$;
revoke all on function public.payouts_record_handling() from public, anon, authenticated;
create trigger payouts_record_handling before update on public.payouts
  for each row execute function public.payouts_record_handling();

create or replace function public.payouts_audit_handling()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_step text;
begin
  if new.manual_reference is not null and new.manual_reference is distinct from old.manual_reference then
    v_step := 'marked_paid';
  elsif new.status = 'processing' and old.status is distinct from 'processing' then
    v_step := 'released';
  else
    return null;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (case when new.handled_by_schedule then 'scheduled run' else coalesce(new.handled_by::text, 'not recorded') end,
          'payout_handled', 'payouts', new.id, jsonb_build_object('method', new.handled_method, 'step', v_step));
  return null;
end;
$$;
revoke all on function public.payouts_audit_handling() from public, anon, authenticated;
create trigger payouts_audit_handling after update on public.payouts
  for each row execute function public.payouts_audit_handling();

-- Method and handler for the payouts an admin screen or export shows. ------------------------------
create or replace function public.admin_payout_handling(p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(o.id, jsonb_build_object(
             'method', o.handled_method,
             'handled_by', case when o.handled_by is null then null else coalesce(nullif(p.display_name, ''), 'Admin') end,
             'scheduled', o.handled_by_schedule,
             'handled_at', o.handled_at,
             'bank_reference', o.manual_reference))
      from public.payouts o
      left join public.profiles p on p.id = o.handled_by
     -- A payout waiting again after a refused transfer has not been handled yet.
     where o.id = any(p_ids) and o.status in ('processing', 'paid', 'failed')), '{}'::jsonb);
end;
$$;
revoke all on function public.admin_payout_handling(uuid[]) from public, anon;
grant execute on function public.admin_payout_handling(uuid[]) to authenticated, service_role;

-- Reconciliation: "matched" only for a recorded settlement; a hand payment without one says so. ------
alter function public.admin_payout_reconciliation(text) rename to admin_payout_reconciliation_pre289;
revoke all on function public.admin_payout_reconciliation_pre289(text) from public, anon, authenticated;
grant execute on function public.admin_payout_reconciliation_pre289(text) to service_role;
create or replace function public.admin_payout_reconciliation(p_state text default 'attention')
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  with base as (
    select o.*, public.payout_is_split(o.id) as split, p.paid_at as money_in_at, p.settled_at as money_settled_at,
           p.provider_settled_minor,
           case when public.payout_is_split(o.id) then o.amount_minor else public.provider_expected_minor(o.payment_id) end as expected,
           coalesce(o.released_at, o.created_at) as sort_at
      from public.payouts o
      left join public.payments p on p.id = o.payment_id
     where o.status <> 'cancelled' and (not public.payout_is_split(o.id) or o.status in ('processing', 'paid', 'failed'))
  ), rows as (
    select b.*,
           case when b.split then b.settled_minor when b.money_settled_at is not null then coalesce(b.provider_settled_minor, b.expected) end as settled,
           case
             when b.status = 'failed' then 'failed'
             when b.split then case
               when b.reconcile_state = 'difference' then 'difference'
               when b.status = 'processing' and b.settled_at is null
                    and b.released_at < timezone('utc', now()) - make_interval(days => s.payout_settle_after_days) then 'unsettled'
               when b.reconcile_state = 'matched' then 'matched'
               else 'open' end
             when b.money_settled_at is not null then
               case when coalesce(b.provider_settled_minor, b.expected) <> b.expected then 'difference' else 'matched' end
             when b.status = 'paid' and b.handled_method = 'manual' then 'paid_by_hand'
             when b.money_in_at < timezone('utc', now()) - make_interval(days => s.payout_settle_after_days) then 'unsettled'
             else 'open' end as state
      from base b
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(q.r order by q.sort_at desc) from (
        select jsonb_build_object(
                 'payout_id', r.id, 'reference', r.reference, 'booking_id', r.booking_id, 'stage', r.stage,
                 'method', r.method, 'status', r.status, 'split', r.split, 'payment_id', r.payment_id,
                 'expected_minor', r.expected, 'settled_minor', r.settled, 'difference_minor', r.settled - r.expected,
                 'state', r.state, 'attempts', r.attempts, 'last_error_code', r.last_error_code,
                 'released_at', r.released_at, 'money_in_at', r.money_in_at) as r, r.sort_at
          from rows r
         where p_state = 'all' or (p_state = 'attention' and r.state in ('difference', 'failed', 'unsettled')) or p_state = r.state
         order by r.sort_at desc
         limit 200) q), '[]'::jsonb),
    'totals', (
      select jsonb_build_object('expected_minor', coalesce(sum(t.expected), 0), 'settled_minor', coalesce(sum(t.settled), 0),
               'differences', count(*) filter (where t.state = 'difference'))
        -- A payment counts once however many payouts it funds.
        from (select distinct on (case when split then id else coalesce(payment_id, id) end) expected, settled, state
                from rows order by case when split then id else coalesce(payment_id, id) end) t),
    'settle_after_days', s.payout_settle_after_days)
    into v;
  return v;
end;
$$;
revoke all on function public.admin_payout_reconciliation(text) from public, anon;
grant execute on function public.admin_payout_reconciliation(text) to authenticated, service_role;
