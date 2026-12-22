-- Migration 150: a WhatsApp message to a vendor no longer greets them with their buyer-mode profile name.
--
-- Cause: booking_wa_claim_base (migration 5, the claim behind every booking WhatsApp message, visit reminders included) and
-- vendor_wa_alert_claim (migration 30) set each recipient's first_name from profiles.display_name, whatever the recipient's role.
-- For a vendor that is the name on the buyer-mode profile. The vendor name shown to the buyer also preferred
-- vendor_profiles.display_name over the public business name.
-- Now: a vendor recipient carries first_name null and the public business_name; the worker applies one rule to it
-- (supabase/functions/_shared/recipient-name.ts). The buyer still gets their own first name. vendor_name for the buyer prefers
-- the business name, as everywhere else.
-- Down: supabase/rollbacks/20261211000150_whatsapp_recipient_names_by_mode.down.sql

create or replace function public.booking_wa_claim_base(p_limit integer default 20, p_lease_seconds integer default 120)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   public.booking_wa_queue;
  v_ev    public.booking_events;
  v_b     public.bookings;
  v_out   jsonb := '[]'::jsonb;
  v_recip jsonb;
  v_ident record;
  v_vendor_name text;
  v_user  uuid;
  v_role  text;
begin
  for v_row in
    select * from public.booking_wa_queue
     where (status = 'queued' or (status = 'processing' and lease_expires_at < timezone('utc', now())))
       and attempts < 5
     order by created_at
     limit greatest(p_limit, 1)
     for update skip locked
  loop
    update public.booking_wa_queue
       set status = 'processing', attempts = attempts + 1,
           lease_expires_at = timezone('utc', now()) + make_interval(secs => p_lease_seconds)
     where id = v_row.id;

    select * into v_ev from public.booking_events where id = v_row.event_id;
    select * into v_b from public.bookings where id = v_row.booking_id;
    if v_ev.id is null or v_b.id is null then
      update public.booking_wa_queue set status = 'failed' where id = v_row.id;
      continue;
    end if;

    select coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''))
      into v_vendor_name
      from public.vendor_profiles vp where vp.id = v_b.vendor_profile_id;

    v_recip := '[]'::jsonb;
    foreach v_role in array array['buyer', 'vendor'] loop
      v_user := case v_role when 'buyer' then v_b.buyer_user_id else v_b.vendor_user_id end;
      continue when v_user is null;
      select wi.id, wi.last_inbound_at, wi.opted_out_at
        into v_ident
        from public.whatsapp_identities wi
       where wi.user_id = v_user and not wi.blocked and not wi.unreachable
       order by wi.last_inbound_at desc nulls last
       limit 1;
      continue when v_ident.id is null;
      v_recip := v_recip || jsonb_build_array(jsonb_build_object(
        'role', v_role,
        'user_id', v_user,
        'identity_id', v_ident.id,
        'last_inbound_at', v_ident.last_inbound_at,
        'opted_out_at', v_ident.opted_out_at,
        -- A buyer is greeted by their own first name. A vendor never is: the profile name is the buyer-mode name, so the vendor
        -- recipient carries the public business name instead and the worker applies the one naming rule to it.
        'first_name', case when v_role = 'buyer'
          then nullif(split_part(btrim(coalesce((select p.display_name from public.profiles p where p.id = v_user), '')), ' ', 1), '') end,
        'business_name', case when v_role = 'vendor'
          then (select nullif(btrim(vp.business_name), '') from public.vendor_profiles vp where vp.id = v_b.vendor_profile_id) end,
        'plan', public.booking_wa_plan(v_user, v_b.id)
      ));
    end loop;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'queue_id', v_row.id,
      'booking_id', v_b.id,
      'event_key', v_ev.event_key,
      'event', jsonb_build_object('id', v_ev.id, 'actor_role', v_ev.actor_role,
                                  'amount_minor', v_ev.amount_minor, 'meta', v_ev.meta, 'at', v_ev.created_at),
      'vendor_name', v_vendor_name,
      'recipients', v_recip
    ));
  end loop;
  return v_out;
end;
$$;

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
      -- The recipient is a vendor: greeted by the public business name, never the buyer-mode profile name.
      'first_name', null,
      'business_name', (select nullif(btrim(vp.business_name), '') from public.vendor_profiles vp where vp.user_id = v_row.user_id limit 1),
      'params', v_row.params));
  end loop;
  return v_out;
end;
$$;
