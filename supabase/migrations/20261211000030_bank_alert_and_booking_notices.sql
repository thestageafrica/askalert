-- =============================================================================
-- 1. Buyer progress notifications opened "page not found".
--    The milestone fan-out wrote /app/request/<id>, which is not a page in the static app. The
--    request page is /app/request/open/?id=<id>. The link fixer now repairs that shape (and the
--    same shape for chats), and old stored notifications are repaired.
-- 2. The WhatsApp note a buyer got after paying the inspection fee read like a payment for the job
--    ("Booking is confirmed: your job on 13 Dec in Lagos"). The inspection fee now has its own
--    template, askalert_inspection_booked, and the booking's service name travels to every booking
--    template.
-- 3. WhatsApp safety alert when a vendor's payout account is changed (askalert_bank_changed),
--    and a "this was not me" action that pauses payouts longer and tells the admins.
-- Down: supabase/rollbacks/20261211000030_bank_alert_and_booking_notices.down.sql
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Links
-- ---------------------------------------------------------------------------
create or replace function public.notification_fixed_link(p_url text, p_data jsonb)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_req uuid := null;
  v_id  uuid := null;
begin
  if p_url is null then
    return p_url;
  end if;
  if p_url ~ '^/app/requests/detail/' then
    begin v_req := nullif(p_data->>'request_id', '')::uuid; exception when others then v_req := null; end;
    if v_req is null then
      begin v_id := nullif(p_data->>'booking_id', '')::uuid; exception when others then v_id := null; end;
      if v_id is null then
        begin v_id := (substring(p_url from 'id=([0-9a-fA-F-]{36})'))::uuid; exception when others then v_id := null; end;
      end if;
      if v_id is not null then
        select m.request_id into v_req
          from public.bookings b join public.missions m on m.id = b.mission_id
         where b.id = v_id;
        if v_req is null and exists (select 1 from public.requests r where r.id = v_id) then
          v_req := v_id;
        end if;
      end if;
    end if;
    return case when v_req is not null then '/app/request/open/?id=' || v_req::text else '/app/requests/' end;
  end if;
  -- A live id in the path is not a page in the static app; the id goes in the query.
  if p_url ~ '^/app/request/[0-9a-fA-F-]{36}/?$' then
    return '/app/request/open/?id=' || substring(p_url from '^/app/request/([0-9a-fA-F-]{36})');
  end if;
  if p_url ~ '^/app/chat/[0-9a-fA-F-]{36}/?$' then
    return '/app/chat/open/?id=' || substring(p_url from '^/app/chat/([0-9a-fA-F-]{36})');
  end if;
  if p_url ~ '^/vendor/chat/[0-9a-fA-F-]{36}/?$' then
    return '/vendor/chat/open/?id=' || substring(p_url from '^/vendor/chat/([0-9a-fA-F-]{36})');
  end if;
  if p_url ~ '^/app/claims(/|$)' then
    return '/app/disputes/';
  end if;
  if p_url ~ '^/app/invoice/' then
    return '/checkout/' || substring(p_url from '\?.*$');
  end if;
  if p_url ~ '^/vendor/bank-account(/|$)' then
    return '/vendor/account/payout/';
  end if;
  if p_url ~ '^/vendor/help(/|$)' then
    return '/app/help/';
  end if;
  return p_url;
end;
$$;

update public.notifications
   set url = public.notification_fixed_link(url, data),
       data = case when data ? 'url' then jsonb_set(data, '{url}', to_jsonb(public.notification_fixed_link(data->>'url', data))) else data end
 where url ~ '^/(app|vendor)/(request|chat)/[0-9a-fA-F-]{36}/?$';

-- ---------------------------------------------------------------------------
-- 2. The service name for every booking note, and the inspection fee template
-- ---------------------------------------------------------------------------
create or replace function public.booking_service_label(p_booking_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select initcap(replace(ri.service_slug, '-', ' '))
       from public.request_items ri where ri.request_id = m.request_id order by ri.sort_order limit 1),
    (select initcap(replace(r.category_slug, '-', ' ')) from public.requests r where r.id = m.request_id))
  from public.bookings b join public.missions m on m.id = b.mission_id
 where b.id = p_booking_id;
$$;
revoke all on function public.booking_service_label(uuid) from public, anon, authenticated;
grant execute on function public.booking_service_label(uuid) to service_role;

create or replace function public.booking_wa_claim(p_limit integer default 20, p_lease_seconds integer default 120)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_in   jsonb;
  v_out  jsonb := '[]'::jsonb;
  v_item jsonb;
  v_keep jsonb;
  v_r    jsonb;
  v_d    jsonb;
begin
  v_in := public.booking_wa_claim_base(p_limit, p_lease_seconds);
  for v_item in select * from jsonb_array_elements(v_in) loop
    if (v_item->>'event_key') like 'visit_reminder%' then
      v_keep := '[]'::jsonb;
      for v_r in select * from jsonb_array_elements(v_item->'recipients') loop
        begin
          v_d := public.reminder_wa_decide(
            (v_r->>'user_id')::uuid, v_r->>'role', (v_item->>'booking_id')::uuid, (v_item->'event'->>'id')::uuid);
        exception when others then
          v_d := jsonb_build_object('outcome', 'skip', 'reason', 'gate_error');
        end;
        if v_d->>'outcome' = 'send' then
          v_keep := v_keep || jsonb_build_array(v_r);
        end if;
      end loop;
      v_item := jsonb_set(v_item, '{recipients}', v_keep);
    end if;
    v_item := v_item || jsonb_build_object('service_name', public.booking_service_label((v_item->>'booking_id')::uuid));
    v_out := v_out || jsonb_build_array(v_item);
  end loop;
  return v_out;
end;
$$;
revoke all on function public.booking_wa_claim(integer, integer) from public, anon, authenticated;
grant execute on function public.booking_wa_claim(integer, integer) to service_role;

insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values,
  audience, notification_event, plan_requirement, status
) values
(
  'askalert_inspection_booked', 'en', 'UTILITY',
  'Hi {{name}}, your inspection fee of {{amount}} for {{service}} is paid. {{vendor_first_name}} will visit {{visit_when}}. Open AskAlert to see the details and your arrival code.',
  array['name','amount','service','vendor_first_name','visit_when'],
  '[{"type":"url","text":"Open request","url":"https://www.askalert.com/app/requests"}]'::jsonb,
  '{"name":"Ada","amount":"NGN 5,000","service":"AC servicing","vendor_first_name":"Chidi","visit_when":"on 13 Dec at 10:00 AM"}'::jsonb,
  'buyer', 'inspection_booked', null, 'draft'
)
on conflict (name, language_code) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Bank change alert on WhatsApp
-- ---------------------------------------------------------------------------
create table if not exists public.vendor_wa_alerts (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('bank_changed')),
  user_id          uuid not null,
  ref_id           uuid not null,
  params           jsonb not null default '{}'::jsonb,
  status           text not null default 'queued' check (status in ('queued', 'processing', 'done', 'skipped', 'failed')),
  reason           text,
  attempts         integer not null default 0,
  lease_expires_at timestamptz,
  created_at       timestamptz not null default timezone('utc', now()),
  unique (kind, ref_id)
);
alter table public.vendor_wa_alerts enable row level security;
grant select, insert, update, delete on table public.vendor_wa_alerts to service_role;

alter table public.vendor_bank_accounts add column if not exists reported_not_me_at timestamptz;

create or replace function public.vendor_wa_alert_claim(p_limit integer default 20, p_lease_seconds integer default 120)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   public.vendor_wa_alerts;
  v_ident record;
  v_out   jsonb := '[]'::jsonb;
begin
  for v_row in
    select * from public.vendor_wa_alerts
     where (status = 'queued' or (status = 'processing' and lease_expires_at < timezone('utc', now())))
       and attempts < 5
     order by created_at
     limit greatest(p_limit, 1)
     for update skip locked
  loop
    update public.vendor_wa_alerts
       set status = 'processing', attempts = attempts + 1,
           lease_expires_at = timezone('utc', now()) + make_interval(secs => p_lease_seconds)
     where id = v_row.id;
    select wi.id, wi.last_inbound_at, wi.opted_out_at into v_ident
      from public.whatsapp_identities wi
     where wi.user_id = v_row.user_id and not wi.blocked and not wi.unreachable
     order by wi.last_inbound_at desc nulls last limit 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'alert_id', v_row.id,
      'kind', v_row.kind,
      'user_id', v_row.user_id,
      'identity_id', v_ident.id,
      'opted_out_at', v_ident.opted_out_at,
      'first_name', nullif(split_part(btrim(coalesce((select p.display_name from public.profiles p where p.id = v_row.user_id), '')), ' ', 1), ''),
      'params', v_row.params));
  end loop;
  return v_out;
end;
$$;
revoke all on function public.vendor_wa_alert_claim(integer, integer) from public, anon, authenticated;
grant execute on function public.vendor_wa_alert_claim(integer, integer) to service_role;

-- One usage event per alert, with its estimated cost. A safety alert is not counted against the vendor allowance.
create or replace function public.vendor_wa_alert_complete(p_alert_id uuid, p_status text, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.vendor_wa_alerts;
  v_cost integer;
begin
  if p_status not in ('done', 'skipped', 'failed', 'queued') then
    raise exception 'status_invalid' using errcode = '22023';
  end if;
  select * into v_row from public.vendor_wa_alerts where id = p_alert_id;
  if v_row.id is null then
    return;
  end if;
  update public.vendor_wa_alerts
     set status = p_status, reason = p_reason, lease_expires_at = null
   where id = p_alert_id;
  if p_status = 'done' then
    select coalesce(reminder_wa_cost_minor, 400) into v_cost from public.booking_policy_settings where id = 'default';
    insert into public.usage_events (user_id, mode, type, action, units, est_cost_minor, idempotency_key)
    values (v_row.user_id, 'vendor', 'wa_reminder', 'exempt', 1, coalesce(v_cost, 400), 'wa_alert:' || p_alert_id::text)
    on conflict do nothing;
  end if;
end;
$$;
revoke all on function public.vendor_wa_alert_complete(uuid, text, text) from public, anon, authenticated;
grant execute on function public.vendor_wa_alert_complete(uuid, text, text) to service_role;

-- The confirm function queues the alert when the account really changed.
alter function public.service_vendor_bank_confirm(uuid, text) rename to service_vendor_bank_confirm_base;
revoke all on function public.service_vendor_bank_confirm_base(uuid, text) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_confirm_base(uuid, text) to service_role;

create or replace function public.service_vendor_bank_confirm(p_check_id uuid, p_subaccount_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res   jsonb := public.service_vendor_bank_confirm_base(p_check_id, p_subaccount_ref);
  c       public.vendor_bank_checks;
  v_user  uuid;
  v_until timestamptz;
begin
  if coalesce((v_res->>'changed')::boolean, false) then
    begin
      select * into c from public.vendor_bank_checks where id = p_check_id;
      select vp.user_id into v_user from public.vendor_profiles vp where vp.id = c.vendor_profile_id;
      v_until := nullif(v_res->>'paused_until', '')::timestamptz;
      insert into public.vendor_wa_alerts (kind, user_id, ref_id, params)
      values ('bank_changed', v_user, p_check_id, jsonb_build_object(
        'last4', c.account_last4,
        'until', case when v_until is null then 'further notice'
                      else to_char((v_until at time zone 'UTC') + interval '1 hour', 'FMDD FMMon, FMHH12:MI AM') end))
      on conflict (kind, ref_id) do nothing;
    exception when others then
      null; -- The alert never stops the account from being saved.
    end;
  end if;
  return v_res;
end;
$$;
revoke all on function public.service_vendor_bank_confirm(uuid, text) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_confirm(uuid, text) to service_role;

-- "This was not me": payouts stay paused for a week and the admins are told.
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('vendor_bank_not_me', 'vendor', 'We paused your payouts', 'You told us the payout account change was not you. Payouts are paused for 7 days and our team will contact you.', '/vendor/account/payout/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

create or replace function public.vendor_bank_report_not_me()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  vp      public.vendor_profiles;
  a       public.vendor_bank_accounts;
  v_until timestamptz;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into vp from public.vendor_profiles where user_id = v_uid;
  if not found then
    raise exception 'not_a_vendor' using errcode = '42501';
  end if;
  select * into a from public.vendor_bank_accounts where vendor_profile_id = vp.id for update;
  if not found then
    raise exception 'no_account' using errcode = '22023';
  end if;
  v_until := greatest(coalesce(a.payouts_paused_until, timezone('utc', now())), timezone('utc', now()) + interval '7 days');
  update public.vendor_bank_accounts
     set payouts_paused_until = v_until, reported_not_me_at = timezone('utc', now()), updated_at = timezone('utc', now())
   where vendor_profile_id = vp.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_uid::text, 'vendor_bank_not_me', 'vendor_bank_accounts', vp.id,
          jsonb_build_object('last4', a.account_last4, 'paused_until', v_until));
  begin
    perform public.notify(v_uid::text, 'vendor', 'vendor_bank_not_me', '{}'::jsonb, null,
      'vendor_bank_not_me:' || vp.id::text || ':' || to_char(timezone('utc', now()), 'YYYYMMDD'), vp.id::text, null);
    perform public.notify_admins(
      'system', 'A vendor says a payout account change was not them',
      'A vendor reported that a change to their payout account was not made by them. Their payouts are paused for 7 days. Contact the vendor.',
      'vendor_profile', vp.id::text, '/admin/payouts/',
      'vendor_bank_not_me_admin:' || vp.id::text || ':' || to_char(timezone('utc', now()), 'YYYYMMDD'),
      'all', null, 'admin_operations');
  exception when others then
    null;
  end;
  return jsonb_build_object('ok', true, 'paused_until', v_until);
end;
$$;
revoke all on function public.vendor_bank_report_not_me() from public, anon;
grant execute on function public.vendor_bank_report_not_me() to authenticated;
