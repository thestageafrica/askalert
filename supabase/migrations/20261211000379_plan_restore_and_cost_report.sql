-- Restoring an earlier plan version, what a request costs in AI calls and WhatsApp messages, and wallets that do not add up.
-- Down: supabase/rollbacks/20261211000379_plan_restore_and_cost_report.down.sql

-- 1. Plan versions, and publishing an earlier one again.
-- The price charged for Buyer Starter and Vendor Pro is a setting, which could change without a new version, and the first
-- versions were written with a price nobody paid. So the price a version really had is kept when the next one replaces it.
-- For versions replaced before this migration it is not known: they are shown without a price and restore allowances only.
alter table public.plan_versions add column if not exists charged_minor integer check (charged_minor >= 0);

create or replace function public.plan_version_keep_price()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.plan_versions set charged_minor = public.plan_checkout_price(new.plan_id)
   where plan_id = new.plan_id and version = (select max(version) from public.plan_versions where plan_id = new.plan_id and version < new.version);
  return new;
end;
$$;
revoke all on function public.plan_version_keep_price() from public, anon, authenticated;
create trigger plan_versions_keep_price before insert on public.plan_versions
  for each row execute function public.plan_version_keep_price();

create or replace function public.plan_version_price(v public.plan_versions)
returns integer language sql stable security definer set search_path = public as $$
  select case when public.plan_is_free(v.plan_id) then 0
              when v.version = (select max(version) from public.plan_versions where plan_id = v.plan_id) then public.plan_checkout_price(v.plan_id)
              when v.plan_id in ('plan_buyer_starter', 'plan_vendor_pro') then v.charged_minor else v.price_minor end;
$$;
revoke all on function public.plan_version_price(public.plan_versions) from public, anon, authenticated;

create or replace function public.admin_plan_versions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('plan_id', x.plan_id, 'name', x.name, 'mode', x.audience, 'version', x.version, 'current', x.n = 1,
             'price_minor', x.price,
             'limits', x.limits, 'note', x.change_note, 'at', x.created_at) order by x.audience, x.sort_order, x.plan_id, x.version desc)
      from (select v.*, public.plan_version_price(v) as price, p.name, p.audience, p.sort_order, row_number() over (partition by v.plan_id order by v.version desc) as n
              from public.plan_versions v join public.plans p on p.id = v.plan_id) x
     where x.n <= 20), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_plan_versions() from public, anon;
grant execute on function public.admin_plan_versions() to authenticated, service_role;

-- The old price and allowances go out as a new version through admin_publish_plan, so today's limits on a price and an
-- allowance still apply, and plans people already have keep the version they bought.
create or replace function public.admin_restore_plan_version(p_plan_id text, p_version integer, p_base_version integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old public.plan_versions; v_limits jsonb; v_done jsonb;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into v_old from public.plan_versions where plan_id = p_plan_id and version = p_version;
  if v_old.id is null then
    raise exception 'plan_unknown' using errcode = '22023';
  end if;
  -- Only the allowances an admin can set. The others are fixed by us and are the same in every version.
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_limits from jsonb_each(v_old.limits)
   where key in ('requestsPerMonth', 'vendorsPerRequest', 'relayedMessages', 'aiSuggestions', 'bookingFeeWaived', 'leadAlertsPerMonth',
                 'chatMessages', 'maxServiceAreas', 'maxStates', 'allowStatewide', 'whatsappEnabled');
  v_done := public.admin_publish_plan(p_plan_id, p_base_version,
    case when public.plan_is_free(p_plan_id) then public.plan_checkout_price(p_plan_id)
      else coalesce(public.plan_version_price(v_old), public.plan_checkout_price(p_plan_id)) end,
    v_limits, left('Restored version ' || p_version || ': ' || v_reason, 300));
  if (v_done ->> 'changed')::boolean then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'plan_version_restored', 'plan_versions', v_old.id,
      jsonb_build_object('plan_id', p_plan_id, 'restored_version', p_version, 'new_version', v_done -> 'version', 'reason', left(v_reason, 300)));
  end if;
  return v_done;
end;
$$;
revoke all on function public.admin_restore_plan_version(text, integer, integer, text) from public, anon;
grant execute on function public.admin_restore_plan_version(text, integer, integer, text) to authenticated, service_role;

notify pgrst, 'reload schema';
