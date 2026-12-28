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

-- 2. Cost per request. AI calls already carry their request in ai_call_log. Sent WhatsApp messages do not, and old rows are
-- cleared, so a count per request and day is kept from now on: a number only, no text, phone number or name.
create table public.whatsapp_sent_counts (
  day date not null,
  request_id uuid references public.requests (id) on delete cascade,
  sent integer not null default 0 check (sent >= 0)
);
create unique index whatsapp_sent_counts_key on public.whatsapp_sent_counts (day, coalesce(request_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index whatsapp_sent_counts_request_idx on public.whatsapp_sent_counts (request_id);
alter table public.whatsapp_sent_counts enable row level security;
revoke all on public.whatsapp_sent_counts from anon, authenticated;
grant select, insert, update, delete on public.whatsapp_sent_counts to service_role;
create policy whatsapp_sent_counts_service on public.whatsapp_sent_counts to service_role using (true) with check (true);
-- The first day of counting.
insert into public.whatsapp_sent_counts (day, request_id, sent) values ((now() at time zone 'Africa/Lagos')::date, null, 0);

create or replace function public.whatsapp_message_request(p_payload jsonb, p_thread_id uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  c_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_key text; v_id uuid; v_found uuid;
begin
  foreach v_key in array array['requestId', 'conversationId', 'leadId', 'bookingId', 'paymentId'] loop
    continue when coalesce(p_payload ->> v_key, '') !~* c_uuid;
    v_id := (p_payload ->> v_key)::uuid;
    v_found := case v_key
      when 'requestId' then v_id
      when 'conversationId' then (select c.request_id from public.conversations c where c.id = v_id)
      when 'leadId' then (select l.request_id from public.vendor_leads l where l.id = v_id)
      when 'bookingId' then (select m.request_id from public.bookings b join public.missions m on m.id = b.mission_id where b.id = v_id)
      else (public.payment_request_context(v_id) ->> 'request_id')::uuid end;
    select r.id into v_found from public.requests r where r.id = v_found;
    if v_found is not null then return v_found; end if;
  end loop;
  select r.id into v_found from public.requests r where r.request_ref = p_payload -> 'templateValues' ->> 'request_ref';
  if v_found is null and p_thread_id is not null then
    select r.id into v_found from public.threads t join public.requests r on r.id = case when t.request_id ~* c_uuid then t.request_id::uuid end
     where t.id = p_thread_id;
  end if;
  return v_found;
end;
$$;
revoke all on function public.whatsapp_message_request(jsonb, uuid) from public, anon, authenticated;

create or replace function public.whatsapp_count_sent()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Counting must never stop a message being marked as sent.
  begin
    insert into public.whatsapp_sent_counts as t (day, request_id, sent)
    values ((now() at time zone 'Africa/Lagos')::date, public.whatsapp_message_request(new.payload, new.thread_id), 1)
    on conflict (day, coalesce(request_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set sent = t.sent + 1;
  exception when others then
    perform public.ops_alert('whatsapp_count_sent', sqlstate);
  end;
  return new;
end;
$$;
revoke all on function public.whatsapp_count_sent() from public, anon, authenticated;
create trigger whatsapp_outbox_count_sent after update of status on public.whatsapp_outbox
  for each row when (new.status = 'sent' and old.status is distinct from 'sent') execute function public.whatsapp_count_sent();

create or replace function public.admin_request_cost_report(p_period text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_first date; v_start date;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_period is null or p_period not in ('day', 'month') then
    raise exception 'period_unknown' using errcode = '22023';
  end if;
  v_first := case p_period when 'day' then (now() at time zone 'Africa/Lagos')::date - 30
    else (date_trunc('month', now() at time zone 'Africa/Lagos') - interval '11 months')::date end;
  select min(day) into v_start from public.whatsapp_sent_counts;
  return jsonb_build_object(
    'extra_request_minor', public.price_of('buyer_extra_request'),
    'whatsapp_counted_from', v_start,
    'rows', coalesce((
      with req as (
        select r.id, (r.created_at at time zone 'Africa/Lagos')::date as day
          from public.requests r
         where r.status <> 'draft' and r.created_at >= v_first::timestamp at time zone 'Africa/Lagos'),
      ai as (
        select l.request_id, count(*) as calls, sum(l.cost_kobo) as cost from public.ai_call_log l
         where l.request_id is not null and l.created_at >= v_first::timestamp at time zone 'Africa/Lagos' group by l.request_id),
      wa as (
        select c.request_id, sum(c.sent) as sent from public.whatsapp_sent_counts c where c.request_id is not null group by c.request_id),
      per as (
        select date_trunc(p_period, req.day::timestamp)::date as period, count(*) as requests,
               coalesce(sum(ai.calls), 0) as ai_calls, coalesce(sum(ai.cost), 0) as ai_cost,
               count(*) filter (where req.day >= v_start) as wa_requests,
               coalesce(sum(wa.sent) filter (where req.day >= v_start), 0) as wa_sent
          from req left join ai on ai.request_id = req.id::text left join wa on wa.request_id = req.id
         group by 1)
      select jsonb_agg(jsonb_build_object('period', period, 'requests', requests, 'ai_calls', ai_calls,
               'ai_per_request', round(ai_calls::numeric / requests, 1), 'ai_cost_minor_per_request', round(ai_cost::numeric / requests),
               'whatsapp_requests', wa_requests, 'whatsapp_sent', case when wa_requests > 0 then wa_sent end,
               'whatsapp_per_request', round(wa_sent::numeric / nullif(wa_requests, 0), 1)) order by period desc)
        from per), '[]'::jsonb),
    'unlinked_ai_calls', (select count(*) from public.ai_call_log l
       where l.created_at >= v_first::timestamp at time zone 'Africa/Lagos' and l.request_id is null),
    'unlinked_whatsapp', (select coalesce(sum(sent), 0) from public.whatsapp_sent_counts where request_id is null and day >= v_first));
end;
$$;
revoke all on function public.admin_request_cost_report(text) from public, anon;
grant execute on function public.admin_request_cost_report(text) to authenticated, service_role;

-- 3. Wallets whose balance is not the sum of their movements. Super admin and finance only, and each look is recorded.
drop function public.admin_wallet_mismatches();
create function public.admin_wallet_mismatches()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  perform public.staff_read_record('wallet_mismatches');
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', user_id, 'mode', mode, 'balance_minor', coalesce(w.balance_minor, 0), 'ledger_minor', coalesce(l.total, 0))
             order by abs(coalesce(w.balance_minor, 0) - coalesce(l.total, 0)) desc, user_id, mode)
      from public.credit_wallets w
      full join (select user_id, mode, sum(case when entry_type in ('spend', 'expire', 'void') then -amount_credits else amount_credits end) as total
                   from public.credit_ledger group by user_id, mode) l using (user_id, mode)
     where coalesce(w.balance_minor, 0) <> coalesce(l.total, 0)), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_wallet_mismatches() from public, anon;
grant execute on function public.admin_wallet_mismatches() to authenticated, service_role;

notify pgrst, 'reload schema';
