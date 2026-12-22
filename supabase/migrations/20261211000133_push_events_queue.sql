-- Migration 133: push for allowlisted events, through one queue and one gate.
--
-- Until now only the buyer drain pushed. notify() posted to send-push through app.* settings that are NULL in production and a
-- pg_net schema that does not exist, so it never pushed; directly written notices never tried. Vendors had no push at all.
--
-- What this adds:
--   push_event_allowlist   the (event type, mode) pairs that may push, mirrored from supabase/functions/_shared/push-events.ts
--                          (scenario 182 fails if the two differ). Anything not listed stays in the app only.
--   push_event_deliveries  one row per push to send: status, reason, event key and counts only. Never text or a payload.
--   an AFTER INSERT trigger on notifications that queues a row for an allowlisted notice, then nudges process-jobs through
--                          call_edge_function (migration 125: app_runtime_config, never an app.* setting). One trigger serves
--                          notify() and every direct insert, so no writer changes. A notice with data.milestone belongs to the
--                          buyer drain and is never queued here, so nothing pushes twice. A notice with data.fallbackFrom is the
--                          lead fallback copy of a notice that already pushed.
--   claim_ / finish_push_event_delivery   used by the process-jobs drain, which runs the shared gate (push-gate.ts).
--   notify() without its dead pg_net call and without any app.* setting. Templates and what notify() writes are unchanged.
-- Rows already in any table are not touched.
-- Down: supabase/rollbacks/20261211000133_push_events_queue.down.sql

create table if not exists public.push_event_allowlist (
  event_type text not null,
  mode text not null check (mode in ('buyer', 'vendor')),
  key text not null,
  throttle_minutes integer not null default 0 check (throttle_minutes >= 0),
  primary key (event_type, mode)
);
alter table public.push_event_allowlist enable row level security;
revoke all on table public.push_event_allowlist from public, anon, authenticated;
grant select on table public.push_event_allowlist to service_role;

insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes) values
  ('vendor_lead', 'vendor', 'vendor_new_lead', 0),
  ('quote_accepted', 'vendor', 'vendor_quote_chosen', 0),
  ('booking.paid', 'vendor', 'vendor_booking_confirmed', 0),
  ('payment_confirmed', 'vendor', 'vendor_payment_received', 0),
  ('booking_change_paid', 'vendor', 'vendor_payment_received', 0),
  ('payout.scheduled', 'vendor', 'vendor_payout_update', 0),
  ('payout.processing', 'vendor', 'vendor_payout_update', 0),
  ('payout.paid', 'vendor', 'vendor_payout_update', 0),
  ('payout.failed', 'vendor', 'vendor_payout_update', 0),
  ('payout.held', 'vendor', 'vendor_payout_update', 0),
  ('chat_message', 'vendor', 'vendor_message', 5),
  ('inspection_assigned', 'vendor', 'vendor_visit', 0),
  ('visit_rem_vendor_m1440', 'vendor', 'vendor_visit', 0),
  ('visit_rem_vendor_m120', 'vendor', 'vendor_visit', 0),
  ('visit_rem_vendor_m60', 'vendor', 'vendor_visit', 0),
  ('visit_rem_vendor_p0', 'vendor', 'vendor_visit', 0),
  ('job_price_case_vendor', 'vendor', 'vendor_dispute', 0),
  ('viewing_disputed_vendor', 'vendor', 'vendor_dispute', 0),
  ('visit_photo_refused_vendor', 'vendor', 'vendor_dispute', 0),
  ('visit_resolved_refund_vendor', 'vendor', 'vendor_dispute', 0),
  ('visit_resolved_part_vendor', 'vendor', 'vendor_dispute', 0),
  ('visit_resolved_paid_vendor', 'vendor', 'vendor_dispute', 0),
  ('visit_resolved_open_vendor', 'vendor', 'vendor_dispute', 0),
  ('vendor_status', 'vendor', 'vendor_account_status', 10),
  ('vendor.approved', 'vendor', 'vendor_account_status', 10),
  ('vendor.needs_info', 'vendor', 'vendor_account_status', 10),
  ('vendor.rejected', 'vendor', 'vendor_account_status', 10),
  ('vendor_bank_approved', 'vendor', 'vendor_account_status', 10),
  ('vendor_bank_rejected', 'vendor', 'vendor_account_status', 10),
  ('vendor_bank_changed', 'vendor', 'vendor_account_status', 10),
  ('vendor_bank_not_me', 'vendor', 'vendor_account_status', 10),
  ('payment.receipt', 'buyer', 'buyer_payment_confirmed', 0),
  ('payment.confirmed', 'buyer', 'buyer_payment_confirmed', 0),
  ('support_case_reply', 'buyer', 'buyer_support_reply', 5),
  ('payment.refund', 'buyer', 'buyer_refund_update', 0),
  ('visit_resolved_refund_buyer', 'buyer', 'buyer_refund_update', 0),
  ('visit_resolved_part_buyer', 'buyer', 'buyer_refund_update', 0),
  ('booking_disputed', 'buyer', 'buyer_dispute_update', 0),
  ('booking_dispute_resolved', 'buyer', 'buyer_dispute_update', 0),
  ('booking_appeal_decided', 'buyer', 'buyer_dispute_update', 0),
  ('job_price_case_buyer', 'buyer', 'buyer_dispute_update', 0),
  ('visit_resolved_paid_buyer', 'buyer', 'buyer_dispute_update', 0),
  ('visit_resolved_open_buyer', 'buyer', 'buyer_dispute_update', 0),
  ('visit_rescheduled', 'buyer', 'buyer_visit_changed', 0),
  ('visit_change_requested', 'buyer', 'buyer_visit_changed', 0),
  ('visit_change_declined', 'buyer', 'buyer_visit_changed', 0),
  ('visit_vendor_no_show', 'buyer', 'buyer_visit_no_show', 0),
  ('visit_rem_buyer_m1440', 'buyer', 'buyer_visit_reminder', 0),
  ('visit_rem_buyer_m120', 'buyer', 'buyer_visit_reminder', 0),
  ('visit_rem_buyer_m60', 'buyer', 'buyer_visit_reminder', 0),
  ('visit_rem_buyer_p0', 'buyer', 'buyer_visit_reminder', 0),
  ('visit_reminder_fallback', 'buyer', 'buyer_visit_reminder', 0)
on conflict (event_type, mode) do update set key = excluded.key, throttle_minutes = excluded.throttle_minutes;

create table if not exists public.push_event_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  mode text not null check (mode in ('buyer', 'vendor')),
  event_key text not null,
  notification_id uuid references public.notifications (id) on delete set null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'skipped', 'failed', 'not_attempted')),
  reason text check (reason is null or reason ~ '^[a-z0-9_]{1,80}$'),
  throttle_minutes integer not null default 0,
  ref text,
  attempt_count integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  removed_count integer not null default 0,
  not_before timestamptz,
  claimed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
create index if not exists push_event_deliveries_queue_idx on public.push_event_deliveries (created_at) where status = 'queued';
create index if not exists push_event_deliveries_user_key_idx on public.push_event_deliveries (user_id, event_key, created_at desc);
-- One push per payment, whichever route confirmed it: a notice deduped by payment id carries that id as ref (an id, never text).
create unique index if not exists push_event_deliveries_ref_uidx on public.push_event_deliveries (user_id, event_key, ref) where ref is not null;
alter table public.push_event_deliveries enable row level security;
revoke all on table public.push_event_deliveries from public, anon, authenticated;
grant select, insert, update on table public.push_event_deliveries to service_role;
drop policy if exists push_event_deliveries_admin_read on public.push_event_deliveries;
create policy push_event_deliveries_admin_read on public.push_event_deliveries for select to authenticated using (public.is_admin());
grant select on table public.push_event_deliveries to authenticated;

create or replace function public.push_event_enqueue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_throttle integer;
  v_ref text;
begin
  -- The buyer drain owns a notice written with a milestone; the lead fallback notice copies one that already went out.
  if new.data ? 'milestone' or new.data ? 'fallbackFrom' then
    return new;
  end if;
  if new.user_id is null or new.user_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return new;
  end if;
  select a.key, a.throttle_minutes into v_key, v_throttle
    from public.push_event_allowlist a
   where a.event_type = new.event_type and a.mode = coalesce(new.mode, 'buyer');
  if not found then
    return new;
  end if;
  v_ref := case when new.dedupe_key like 'payment.%:%' then split_part(new.dedupe_key, ':', 2) end;
  insert into public.push_event_deliveries (user_id, mode, event_key, notification_id, throttle_minutes, ref)
  values (new.user_id::uuid, coalesce(new.mode, 'buyer'), v_key, new.id, v_throttle, v_ref)
  on conflict do nothing;
  begin
    perform public.call_edge_function('process-jobs?push_events=1', '{}'::jsonb);
  exception when others then
    null; -- the queue is drained on every process-jobs cycle anyway
  end;
  return new;
exception when others then
  return new; -- a queue problem never blocks the in-app notice
end;
$$;
revoke all on function public.push_event_enqueue() from public, anon, authenticated;

drop trigger if exists notifications_push_event_enqueue on public.notifications;
create trigger notifications_push_event_enqueue
  after insert on public.notifications
  for each row execute function public.push_event_enqueue();

create or replace function public.claim_push_event_deliveries(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  with picked as (
    select d.id
      from public.push_event_deliveries d
     where d.status = 'queued'
       and (d.not_before is null or d.not_before <= timezone('utc', now()))
       and (d.claimed_at is null or d.claimed_at < timezone('utc', now()) - interval '5 minutes')
     order by d.created_at asc
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ),
  marked as (
    update public.push_event_deliveries d
       set claimed_at = timezone('utc', now()),
           attempt_count = d.attempt_count + 1,
           updated_at = timezone('utc', now())
      from picked
     where d.id = picked.id
     returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'user_id', m.user_id,
      'mode', m.mode,
      'event_key', m.event_key,
      'notification_id', m.notification_id,
      'attempt_count', m.attempt_count,
      'created_at', m.created_at,
      'quiet_hours', public.notification_person_quiet_hours(m.user_id),
      -- one push per person and event key inside its throttle window: an earlier one sent, or still waiting, in that window
      'throttled', m.throttle_minutes > 0 and exists (
        select 1 from public.push_event_deliveries x
         where x.user_id = m.user_id and x.event_key = m.event_key and x.id <> m.id
           and x.created_at > m.created_at - make_interval(mins => m.throttle_minutes)
           and (x.created_at, x.id::text) < (m.created_at, m.id::text)
           and x.status in ('sent', 'queued'))
    ) order by m.created_at), '[]'::jsonb)
    into v_rows
    from marked m;
  return coalesce(v_rows, '[]'::jsonb);
end;
$$;
revoke all on function public.claim_push_event_deliveries(integer) from public, anon, authenticated;
grant execute on function public.claim_push_event_deliveries(integer) to service_role;

create or replace function public.finish_push_event_delivery(
  p_id uuid,
  p_status text,
  p_reason text default null,
  p_hold_minutes integer default null,
  p_sent integer default 0,
  p_failed integer default 0,
  p_removed integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.push_event_deliveries;
  v_reason text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_status not in ('sent', 'failed', 'skipped', 'queued', 'not_attempted') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  v_reason := nullif(left(regexp_replace(coalesce(p_reason, ''), '[^a-z0-9_]', '', 'gi'), 80), '');
  select * into v_row from public.push_event_deliveries where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if p_status = 'queued' and p_hold_minutes is not null and p_hold_minutes > 0 then
    update public.push_event_deliveries
       set status = 'queued', claimed_at = null,
           not_before = timezone('utc', now()) + make_interval(mins => p_hold_minutes),
           reason = coalesce(v_reason, reason), updated_at = timezone('utc', now())
     where id = p_id;
    return jsonb_build_object('ok', true, 'status', 'queued', 'held', true);
  end if;

  if p_status = 'failed' and v_row.attempt_count < 5 then
    update public.push_event_deliveries
       set status = 'queued', claimed_at = null,
           not_before = timezone('utc', now()) + interval '2 minutes' * greatest(v_row.attempt_count, 1),
           reason = coalesce(v_reason, reason),
           failed_count = failed_count + greatest(coalesce(p_failed, 0), 0),
           updated_at = timezone('utc', now())
     where id = p_id;
    return jsonb_build_object('ok', true, 'status', 'queued', 'retry', true);
  end if;

  update public.push_event_deliveries
     set status = p_status, claimed_at = null, reason = coalesce(v_reason, reason),
         sent_count = sent_count + greatest(coalesce(p_sent, 0), 0),
         failed_count = failed_count + greatest(coalesce(p_failed, 0), 0),
         removed_count = removed_count + greatest(coalesce(p_removed, 0), 0),
         updated_at = timezone('utc', now())
   where id = p_id;
  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;
revoke all on function public.finish_push_event_delivery(uuid, text, text, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.finish_push_event_delivery(uuid, text, text, integer, integer, integer, integer) to service_role;

-- notify(): the same function as migration 20261210000006, without the push call that never worked (app.* settings, pg_net).
-- What it writes, its templates and its dedupe are unchanged; the trigger above queues the push for an allowlisted event.
create or replace function public.notify(
  p_user_id    text,
  p_mode       text,
  p_event_key  text,
  p_params     jsonb  default '{}'::jsonb,
  p_deep_link  text   default null,
  p_dedupe_key text   default null,
  p_id         text   default null,
  p_tx_ref     text   default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tmpl   public.notification_templates%rowtype;
  v_title  text;
  v_body   text;
  v_url    text;
  v_id     uuid;
  v_key    text;
  v_val    text;
  v_mode   text;
begin
  v_mode := coalesce(nullif(trim(p_mode), ''), 'buyer');

  if p_dedupe_key is not null then
    select id into v_id
      from public.notifications
     where dedupe_key = p_dedupe_key
     limit 1;
    if found then
      return v_id;
    end if;
  end if;

  select * into v_tmpl
    from public.notification_templates
   where event_key = p_event_key;

  if not found then
    raise exception 'notify: unknown event_key "%"', p_event_key using errcode = '22023';
  end if;

  v_title := v_tmpl.title_tmpl;
  v_body  := v_tmpl.body_tmpl;

  v_title := replace(v_title, '{{mode}}', v_mode);
  v_body  := replace(v_body,  '{{mode}}', v_mode);

  for v_key, v_val in
    select key, value from jsonb_each_text(coalesce(p_params, '{}'::jsonb))
  loop
    v_title := replace(v_title, '{{' || v_key || '}}', coalesce(v_val, ''));
    v_body  := replace(v_body,  '{{' || v_key || '}}', coalesce(v_val, ''));
  end loop;

  if p_deep_link is not null then
    v_url := p_deep_link;
  elsif v_tmpl.deep_link = 'mode:plan' then
    v_url := case when v_mode = 'vendor' then '/vendor/plan/' else '/app/plan/' end;
  elsif v_tmpl.deep_link = 'mode:credits' then
    v_url := case when v_mode = 'vendor' then '/vendor/credits/' else '/app/credits/' end;
  elsif v_tmpl.deep_link = 'mode:help' then
    v_url := case when v_mode = 'vendor' then '/vendor/help/' else '/app/help/' end;
  elsif v_tmpl.deep_link is not null and v_tmpl.deep_link not like 'mode:%' then
    v_url := v_tmpl.deep_link;
  else
    v_url := public.resolve_deep_link(p_event_key, v_mode, p_id, p_tx_ref);
  end if;

  if v_mode = 'vendor' then
    if v_url is null or v_url = '' then
      v_url := '/vendor/';
    elsif v_url like '/app/%' then
      v_url := '/vendor/' || substr(v_url, length('/app/') + 1);
    elsif v_url = '/app' then
      v_url := '/vendor/';
    end if;
  elsif v_url is null or v_url = '' then
    v_url := '/app/';
  end if;

  insert into public.notifications
    (user_id, event_type, title, body, url, data, mode, dedupe_key)
  values
    (p_user_id, p_event_key, v_title, v_body, v_url,
     coalesce(p_params, '{}'::jsonb) || jsonb_build_object('mode', v_mode),
     v_mode,
     p_dedupe_key)
  returning id into v_id;

  return v_id;
end;
$$;
