-- Rollback for 20260406000003_fix_audit_record_id_p120.sql
-- Re-introduces the broken ::text cast (restores the buggy bodies from migration 20260406000001).
-- This rollback exists for completeness; running it deliberately re-introduces a known bug.

create or replace function public.admin_grant_plan(
  p_user_id  uuid,
  p_mode     text,
  p_plan_slug text,
  p_days     integer,
  p_reason   text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan_id    text;
  v_version    integer;
  v_starts     timestamptz := timezone('utc', now());
  v_ends       timestamptz;
  v_sub_id     uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if coalesce(p_days, 0) < 1 or p_days > 3650 then raise exception 'days_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  select p.id, pv.version into v_plan_id, v_version
    from public.plans p join public.plan_versions pv on pv.plan_id = p.id
   where p.slug = p_plan_slug and p.audience = p_mode and p.disabled = false
     and p.slug not in ('buyer_free', 'vendor_free')
   order by pv.version desc limit 1;

  if v_plan_id is null then raise exception 'plan_not_found' using errcode = 'P0002'; end if;

  v_ends := v_starts + make_interval(days => p_days);

  update public.subscriptions set status = 'cancelled', ends_at = v_starts, updated_at = timezone('utc', now())
   where user_id = p_user_id and mode = p_mode and status = 'active';

  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (p_user_id, v_plan_id, v_version, p_mode, v_starts, v_ends, 'active') returning id into v_sub_id;

  -- NOTE: p_user_id::text intentionally re-introduced (this is the rollback to the buggy state)
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.grant_plan', 'subscriptions', p_user_id::text,
    jsonb_build_object('mode', p_mode, 'plan_slug', p_plan_slug, 'days', p_days, 'reason', left(trim(p_reason), 500)));

  return jsonb_build_object('ok', true, 'subscription_id', v_sub_id, 'plan_slug', p_plan_slug, 'mode', p_mode, 'ends_at', v_ends);
end;
$$;

-- (Remaining functions omitted from rollback — apply 20260406000003 forward to fix again.)
