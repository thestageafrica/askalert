-- =============================================================================
-- Visit reminders on WhatsApp: who is allowed to get one, decided on the server at send time.
--  * Buyer: WhatsApp only with a plan that includes WhatsApp. Otherwise the buyer gets in-app,
--    push and (planned) email, and a skip row (reason not_entitled, user id only) is written.
--  * Optional free allowance for free buyers (admin setting, OFF by default): N a month, at most one
--    per 24 hours.
--  * Vendor: WhatsApp reminders come from the monthly alert allowance. Pro is unlimited. Visit
--    reminders for a paid booking are never throttled. Soft notice at 80%, stop at 100% (push only).
--  * Every WhatsApp send records a usage_event with its estimated cost. A replayed claim sends once.
--  * SMS stays off. Email is recorded as a planned channel only.
-- Down: supabase/rollbacks/20261211000025_reminder_whatsapp_gate.down.sql
-- =============================================================================

alter table public.booking_policy_settings
  add column if not exists reminder_wa_free_enabled boolean not null default false,
  add column if not exists reminder_wa_free_per_month integer not null default 1
    check (reminder_wa_free_per_month between 0 and 10),
  add column if not exists reminder_wa_cost_minor integer not null default 400
    check (reminder_wa_cost_minor between 0 and 100000);

create table if not exists public.reminder_wa_decisions (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null,
  booking_id  uuid not null,
  user_id     uuid not null,
  role        text not null check (role in ('buyer', 'vendor')),
  outcome     text not null check (outcome in ('send', 'skip')),
  reason      text,
  soft_cap    boolean not null default false,
  channels    jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default timezone('utc', now()),
  unique (event_id, user_id)
);
create index if not exists reminder_wa_decisions_user_idx on public.reminder_wa_decisions (user_id, created_at desc);
alter table public.reminder_wa_decisions enable row level security;
grant select, insert, update, delete on table public.reminder_wa_decisions to service_role;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('visit_reminder_fallback', null, 'Your visit is coming up',
   'You have an inspection visit soon. Open the booking to see the time and the arrival code.',
   '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('wa_allowance_soft', 'vendor', 'You have used most of your WhatsApp alerts',
   'You have used 80% of this month''s WhatsApp alerts. Alerts keep coming in the app. Upgrade to Pro for unlimited WhatsApp alerts.',
   '/vendor/plan/', '["in_app","push"]'::jsonb, null),
  ('wa_allowance_hard', 'vendor', 'WhatsApp alerts are used up for this month',
   'You have used all of this month''s WhatsApp alerts. You will still get alerts in the app. Reminders for paid visits still come to WhatsApp.',
   '/vendor/plan/', '["in_app","push"]'::jsonb, null)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- The decision. One row per (event, person), so a replay returns the same answer and counts once.
-- ---------------------------------------------------------------------------
create or replace function public.reminder_wa_decide(
  p_user_id    uuid,
  p_role       text,
  p_booking_id uuid,
  p_event_id   uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev    public.reminder_wa_decisions;
  s         public.booking_policy_settings;
  v_sub     public.subscriptions;
  v_limits  jsonb;
  v_wa      boolean;
  v_b       public.bookings;
  v_outcome text := 'send';
  v_reason  text;
  v_soft    boolean := false;
  v_exempt  boolean := false;
  v_cap     integer;
  v_used    integer;
  v_month   timestamptz := date_trunc('month', timezone('utc', now()));
  v_chan    jsonb := '["whatsapp"]'::jsonb;
  v_mode    text;
begin
  if p_role not in ('buyer', 'vendor') then
    raise exception 'role_invalid' using errcode = '22023';
  end if;

  select * into v_prev from public.reminder_wa_decisions where event_id = p_event_id and user_id = p_user_id;
  if v_prev.id is not null then
    return jsonb_build_object('outcome', v_prev.outcome, 'reason', v_prev.reason, 'soft_cap', v_prev.soft_cap, 'replayed', true);
  end if;

  v_mode := p_role;
  select * into s from public.booking_policy_settings where id = 'default';
  select * into v_b from public.bookings where id = p_booking_id;
  v_sub := public.ensure_plan_assignment(p_user_id, v_mode);
  v_limits := public.plan_limits_for_subscription(v_sub);
  v_wa := coalesce((v_limits->>'whatsappEnabled')::boolean, false);

  if p_role = 'buyer' then
    if not v_wa then
      -- Free buyer: optional allowance, off unless an admin turns it on.
      if coalesce(s.reminder_wa_free_enabled, false)
         and coalesce(s.reminder_wa_free_per_month, 0) > 0
         and (select count(*) from public.usage_events u
               where u.user_id = p_user_id and u.mode = 'buyer' and u.type = 'wa_reminder'
                 and u.created_at >= v_month) < s.reminder_wa_free_per_month
         and not exists (select 1 from public.usage_events u
               where u.user_id = p_user_id and u.mode = 'buyer' and u.type = 'wa_reminder'
                 and u.created_at > timezone('utc', now()) - interval '24 hours') then
        v_outcome := 'send';
        v_reason := 'free_allowance';
      else
        v_outcome := 'skip';
        v_reason := 'not_entitled';
        v_chan := '["in_app","push","email"]'::jsonb;
      end if;
    end if;
  else
    -- Vendor.
    v_exempt := v_b.id is not null and (v_b.status in ('paid', 'completed')
      or exists (select 1 from public.payments pay where pay.booking_id = v_b.id and pay.status = 'paid'));
    v_cap := coalesce(nullif(v_limits->>'leadAlertsPerMonth', '')::integer, 0);
    v_used := (select count(*) from public.usage_events u
                where u.user_id = p_user_id and u.mode = 'vendor' and u.type = 'wa_reminder'
                  and coalesce(u.action, '') <> 'exempt' and u.created_at >= v_month);
    if not v_wa then
      if not v_exempt then
        v_outcome := 'skip'; v_reason := 'not_entitled'; v_chan := '["in_app","push"]'::jsonb;
      end if;
    elsif not v_exempt and v_cap < 100000 then
      if v_used >= v_cap then
        v_outcome := 'skip'; v_reason := 'hard_cap'; v_chan := '["in_app","push"]'::jsonb;
      elsif v_used + 1 >= ceil(v_cap * 0.8) then
        v_soft := true;
      end if;
    end if;
  end if;

  insert into public.reminder_wa_decisions (event_id, booking_id, user_id, role, outcome, reason, soft_cap, channels)
  values (p_event_id, p_booking_id, p_user_id, p_role, v_outcome, v_reason, v_soft, v_chan)
  on conflict (event_id, user_id) do nothing;

  if v_outcome = 'send' then
    insert into public.usage_events (user_id, mode, type, action, units, est_cost_minor, idempotency_key)
    values (p_user_id, p_role, 'wa_reminder', case when v_exempt then 'exempt' else 'send' end, 1,
            coalesce(s.reminder_wa_cost_minor, 400), 'wa_reminder:' || p_event_id::text || ':' || p_user_id::text)
    on conflict do nothing;
  end if;

  -- Plain-language messages. A notification problem never stops the reminder.
  begin
    if v_outcome = 'skip' and v_reason = 'not_entitled' and p_role = 'buyer' then
      perform public.notify(p_user_id::text, 'buyer', 'visit_reminder_fallback',
        jsonb_build_object('booking_id', p_booking_id), null,
        'wa_fallback:' || p_event_id::text, p_booking_id::text, null);
    elsif v_outcome = 'skip' and v_reason = 'hard_cap' then
      perform public.notify(p_user_id::text, 'vendor', 'wa_allowance_hard', '{}'::jsonb, null,
        'wa_hard:' || to_char(v_month, 'YYYY-MM'), null, null);
    elsif v_soft then
      perform public.notify(p_user_id::text, 'vendor', 'wa_allowance_soft', '{}'::jsonb, null,
        'wa_soft:' || to_char(v_month, 'YYYY-MM'), null, null);
    end if;
  exception when others then
    null;
  end;

  return jsonb_build_object('outcome', v_outcome, 'reason', v_reason, 'soft_cap', v_soft, 'replayed', false);
end;
$$;
revoke all on function public.reminder_wa_decide(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.reminder_wa_decide(uuid, text, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- The claim now asks the gate about visit reminders before anyone is told on WhatsApp.
-- ---------------------------------------------------------------------------
alter function public.booking_wa_claim(integer, integer) rename to booking_wa_claim_base;
revoke all on function public.booking_wa_claim_base(integer, integer) from public, anon, authenticated;
grant execute on function public.booking_wa_claim_base(integer, integer) to service_role;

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
revoke all on function public.booking_wa_claim(integer, integer) from public, anon, authenticated;
grant execute on function public.booking_wa_claim(integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Admin setting (admin_super only, audited by a note).
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_reminder_wa_policy(
  p_free_enabled boolean,
  p_free_per_month integer,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change reminder rules' using errcode = '42501';
  end if;
  if p_free_enabled is null or p_free_per_month is null or p_free_per_month < 0 or p_free_per_month > 10 then
    raise exception 'patch_invalid' using errcode = '22023';
  end if;
  update public.booking_policy_settings
     set reminder_wa_free_enabled = p_free_enabled, reminder_wa_free_per_month = p_free_per_month
   where id = 'default';
  begin
    perform public.notify_admins('system', 'Reminder rules changed',
      'Free buyer WhatsApp reminders were changed. ' || coalesce(nullif(btrim(p_note), ''), ''),
      'settings', null, '/admin/settings/', 'reminder_wa_policy:' || extract(epoch from now())::bigint::text,
      'all', null, 'admin_super');
  exception when others then
    null;
  end;
  return jsonb_build_object('free_enabled', p_free_enabled, 'free_per_month', p_free_per_month);
end;
$$;
revoke all on function public.admin_set_reminder_wa_policy(boolean, integer, text) from public, anon;
grant execute on function public.admin_set_reminder_wa_policy(boolean, integer, text) to authenticated;
