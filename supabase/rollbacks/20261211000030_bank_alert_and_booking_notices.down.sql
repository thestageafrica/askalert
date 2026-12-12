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
    v_out := v_out || jsonb_build_array(v_item);
  end loop;
  return v_out;
end;
$$;

drop function if exists public.vendor_bank_report_not_me();
delete from public.notification_templates where event_key = 'vendor_bank_not_me';
drop function if exists public.service_vendor_bank_confirm(uuid, text);
alter function public.service_vendor_bank_confirm_base(uuid, text) rename to service_vendor_bank_confirm;
drop function if exists public.vendor_wa_alert_complete(uuid, text, text);
drop function if exists public.vendor_wa_alert_claim(integer, integer);
alter table public.vendor_bank_accounts drop column if exists reported_not_me_at;
drop table if exists public.vendor_wa_alerts;
delete from public.whatsapp_templates where name = 'askalert_inspection_booked' and status = 'draft';
drop function if exists public.booking_service_label(uuid);
