-- Prompt 134: WhatsApp booking flow, server side.
--
-- WhatsApp never has its own logic for prices, stages or payments. It reads each person's
-- own get_booking_plan and presses the same functions the app presses:
--   booking_wa_claim   : what to tell whom after a booking event (plan included)
--   booking_wa_apply   : a button tap, checked for staleness and repeats, then the same function
-- Nothing here sends a message; the process-jobs worker does that through the send gate.

-- ---------------------------------------------------------------------------
-- 1. Button taps (a token applies once) and the queue of events to tell people about
-- ---------------------------------------------------------------------------
create table if not exists public.booking_wa_taps (
  token_hash text primary key,
  booking_id uuid references public.bookings (id) on delete cascade,
  lead_id    uuid,
  user_id    uuid not null,
  action     text not null,
  result     jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.booking_wa_queue (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null unique,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  event_key  text not null,
  status     text not null default 'queued' check (status in ('queued', 'processing', 'done', 'failed')),
  attempts   integer not null default 0,
  lease_expires_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists booking_wa_queue_status_idx on public.booking_wa_queue (status, created_at);

alter table public.booking_wa_taps  enable row level security;
alter table public.booking_wa_queue enable row level security;
drop policy if exists booking_wa_taps_service on public.booking_wa_taps;
create policy booking_wa_taps_service on public.booking_wa_taps for all to service_role using (true) with check (true);
drop policy if exists booking_wa_queue_service on public.booking_wa_queue;
create policy booking_wa_queue_service on public.booking_wa_queue for all to service_role using (true) with check (true);
revoke all on public.booking_wa_taps, public.booking_wa_queue from anon, authenticated;
grant select, insert, update, delete on public.booking_wa_taps, public.booking_wa_queue to service_role;

create or replace function public.booking_events_queue_wa()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.booking_wa_queue (event_id, booking_id, event_key)
  values (new.id, new.booking_id, new.event_key)
  on conflict (event_id) do nothing;
  return new;
end;
$$;

drop trigger if exists booking_events_queue_wa on public.booking_events;
create trigger booking_events_queue_wa
  after insert on public.booking_events
  for each row execute function public.booking_events_queue_wa();

-- ---------------------------------------------------------------------------
-- 2. Act as a person for the rest of the transaction, so the booking functions
--    check that person exactly as they do in the app.
-- ---------------------------------------------------------------------------
create or replace function public.booking_wa_as(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
end;
$$;
revoke all on function public.booking_wa_as(uuid) from public, anon, authenticated;
grant execute on function public.booking_wa_as(uuid) to service_role;

create or replace function public.booking_wa_plan(p_user_id uuid, p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.booking_wa_as(p_user_id);
  return public.get_booking_plan(p_booking_id);
exception when others then
  return null;
end;
$$;
revoke all on function public.booking_wa_plan(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_wa_plan(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Claim events to tell people about. One row per event with both sides' own plan.
-- ---------------------------------------------------------------------------
create or replace function public.booking_wa_claim(p_limit integer default 20, p_lease_seconds integer default 120)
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

    select coalesce(nullif(btrim(vp.display_name), ''), nullif(btrim(vp.business_name), ''))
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
        'first_name', nullif(split_part(btrim(coalesce((select p.display_name from public.profiles p where p.id = v_user), '')), ' ', 1), ''),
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
revoke all on function public.booking_wa_claim(integer, integer) from public, anon, authenticated;
grant execute on function public.booking_wa_claim(integer, integer) to service_role;

create or replace function public.booking_wa_complete(p_queue_id uuid, p_ok boolean)
returns void
language sql
security definer
set search_path = public
as $$
  update public.booking_wa_queue
     set status = case when p_ok then 'done' else 'queued' end, lease_expires_at = null
   where id = p_queue_id;
$$;
revoke all on function public.booking_wa_complete(uuid, boolean) from public, anon, authenticated;
grant execute on function public.booking_wa_complete(uuid, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 4. A button tap. Order of checks: who, repeat, stale, input, then the real function.
-- ---------------------------------------------------------------------------
create or replace function public.booking_wa_apply(
  p_user_id       uuid,
  p_booking_id    uuid,
  p_action        text,
  p_state_version integer,
  p_token_hash    text,
  p_input         jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b       public.bookings;
  v_plan    jsonb;
  v_amount  integer := nullif(p_input->>'amount_minor', '')::integer;
  v_text    text    := coalesce(p_input->>'text', '');
  v_mats    boolean := coalesce((p_input->>'includes_materials')::boolean, false);
  v_trans   boolean := coalesce((p_input->>'includes_transport')::boolean, false);
  v_change  uuid;
  v_pay     jsonb;
  v_result  jsonb;
  v_purpose text;
  v_next    jsonb;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if not found then
    return jsonb_build_object('status', 'error', 'code', 'booking_not_found');
  end if;
  if p_user_id is distinct from v_b.buyer_user_id and p_user_id is distinct from v_b.vendor_user_id then
    return jsonb_build_object('status', 'error', 'code', 'not_authorised');
  end if;

  if exists (select 1 from public.booking_wa_taps where token_hash = p_token_hash) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if v_b.state_version <> p_state_version then
    return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
  end if;

  -- Actions that need something typed first.
  if p_action in ('send_job_price', 'send_job_price_form', 'send_fixed_price', 'negotiate_job_price', 'raise_extra_work')
     and coalesce(v_amount, 0) <= 0 then
    return jsonb_build_object('status', 'needs_input', 'prompt',
      case p_action when 'negotiate_job_price' then 'counter_amount'
                    when 'raise_extra_work' then 'extra_work' else 'price' end);
  end if;
  if p_action = 'report_issue' and char_length(btrim(v_text)) < 5 then
    return jsonb_build_object('status', 'needs_input', 'prompt', 'issue');
  end if;

  perform public.booking_wa_as(p_user_id);
  v_plan := public.get_booking_plan(p_booking_id);

  begin
    case p_action
      when 'pay_inspection_fee' then
        v_pay := public.create_booking_payment(p_booking_id, 'inspection_fee', null);
      when 'pay_balance' then
        v_pay := public.create_booking_payment(p_booking_id, 'inspection_balance', null);
      when 'pay_service' then
        v_pay := public.create_booking_payment(p_booking_id,
          case when coalesce(v_b.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end, null);
      when 'pay_change_order' then
        v_pay := public.create_booking_payment(p_booking_id, 'change_order', null);
      when 'accept_job_price' then
        perform public.booking_buyer_accept_job_price(p_booking_id, p_state_version);
        v_next := (public.get_booking_plan(p_booking_id))->'next_action';
        v_purpose := v_next->>'purpose';
        if v_purpose is not null then
          v_pay := public.create_booking_payment(p_booking_id, v_purpose, null);
        end if;
      when 'accept_fixed_price' then
        perform public.buyer_accept_fixed_price(p_booking_id);
        v_next := (public.get_booking_plan(p_booking_id))->'next_action';
        v_purpose := v_next->>'purpose';
        if v_purpose is not null then
          v_pay := public.create_booking_payment(p_booking_id, v_purpose, null);
        end if;
      when 'decline_job_price' then
        perform public.booking_buyer_decline_job_price(p_booking_id, p_state_version, '');
      when 'negotiate_job_price' then
        perform public.booking_buyer_counter_job_price(p_booking_id, p_state_version, v_amount);
      when 'accept_job_counter' then
        perform public.booking_vendor_respond_job_counter(p_booking_id, p_state_version, true);
      when 'keep_job_price' then
        perform public.booking_vendor_respond_job_counter(p_booking_id, p_state_version, false);
      when 'skip_inspection' then
        perform public.request_skip_inspection(p_booking_id, 'buyer');
      when 'no_inspection_needed' then
        perform public.request_skip_inspection(p_booking_id, 'vendor');
      when 'agree_skip_inspection' then
        perform public.respond_skip_inspection(p_booking_id, true);
      when 'keep_inspection' then
        if v_b.skip_status = 'price_sent' and p_user_id = v_b.buyer_user_id then
          perform public.buyer_decline_fixed_price(p_booking_id);
        else
          perform public.respond_skip_inspection(p_booking_id, false);
        end if;
      when 'send_fixed_price' then
        perform public.vendor_send_fixed_price(p_booking_id, v_amount,
          jsonb_build_object('includesMaterials', v_mats, 'includesTransport', v_trans, 'conditions', v_text));
      when 'mark_visit_done' then
        perform public.booking_vendor_mark_visit_done(p_booking_id, p_state_version);
      when 'send_job_price', 'send_job_price_form' then
        perform public.booking_vendor_send_job_price(p_booking_id, p_state_version, v_amount, v_mats, v_trans, v_text);
      when 'start_job' then
        perform public.vendor_start_booking(p_booking_id);
      when 'mark_job_done' then
        perform public.booking_vendor_mark_job_done(p_booking_id, p_state_version);
      when 'raise_extra_work' then
        perform public.vendor_request_change(p_booking_id, v_amount, v_text, null);
      when 'approve_change', 'decline_change' then
        select (c->>'id')::uuid into v_change
          from jsonb_array_elements(coalesce(v_plan->'change_requests', '[]'::jsonb)) c
         where c->>'status' = 'requested' limit 1;
        if v_change is null then
          return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
        end if;
        perform public.buyer_respond_change_request(v_change, p_action = 'approve_change');
      when 'cancel_change_request' then
        select (c->>'id')::uuid into v_change
          from jsonb_array_elements(coalesce(v_plan->'change_requests', '[]'::jsonb)) c
         where c->>'status' in ('pending_admin', 'requested') limit 1;
        if v_change is null then
          return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
        end if;
        perform public.vendor_cancel_change_request(v_change);
      when 'confirm_job_done' then
        perform public.booking_buyer_confirm_job_done(p_booking_id, p_state_version);
      when 'report_issue' then
        perform public.booking_dispute(p_booking_id, p_state_version, btrim(v_text));
      else
        -- Reschedule, rating and anything else that needs the app: a link, nothing changed.
        return jsonb_build_object('status', 'app_only');
    end case;
  exception when others then
    if sqlerrm like '%stale_state_version%' or sqlerrm like '%wrong_stage%' then
      return jsonb_build_object('status', 'stale', 'state_version',
        (select state_version from public.bookings where id = p_booking_id));
    end if;
    return jsonb_build_object('status', 'error',
      'code', coalesce(nullif(split_part(sqlerrm, ' ', 1), ''), 'failed'));
  end;

  v_result := case
    when v_pay is not null then jsonb_build_object('status', 'payment', 'payment', v_pay)
    else jsonb_build_object('status', 'ok') end;

  insert into public.booking_wa_taps (token_hash, booking_id, user_id, action, result)
  values (p_token_hash, p_booking_id, p_user_id, p_action, v_result)
  on conflict (token_hash) do nothing;

  return v_result;
end;
$$;
revoke all on function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Six new utility templates. Draft until Meta approves them; the worker refuses
--    to send a template that is not approved.
-- ---------------------------------------------------------------------------
insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values,
  audience, notification_event, plan_requirement, status
) values
(
  'askalert_inspection_choice', 'en', 'UTILITY',
  'Hi {{name}}, about your {{service}} booking: the inspection step can be skipped if you both agree. Open the request to answer.',
  array['name','service'],
  '[{"type":"url","text":"Open request","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","service":"AC servicing"}'::jsonb,
  'both', 'inspection_choice', null, 'draft'
),
(
  'askalert_payment_due', 'en', 'UTILITY',
  'Hi {{name}}, a payment of {{amount}} for {{service}} is due. Check the breakdown and pay on AskAlert.',
  array['name','amount','service'],
  '[{"type":"url","text":"Pay now","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","amount":"NGN 5,000","service":"AC servicing"}'::jsonb,
  'buyer', 'payment_due', null, 'draft'
),
(
  'askalert_job_price_ready', 'en', 'UTILITY',
  'Hi {{name}}, {{vendor_first_name}} sent a job price of {{amount}} for {{service}}. Open the request to accept, negotiate or decline.',
  array['name','vendor_first_name','amount','service'],
  '[{"type":"url","text":"See job price","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","vendor_first_name":"Chidi","amount":"NGN 45,000","service":"AC servicing"}'::jsonb,
  'buyer', 'job_price_ready', null, 'draft'
),
(
  'askalert_inspection_reminder', 'en', 'UTILITY',
  'Hi {{name}}, a reminder: your inspection for {{service}} is on {{visit_date}} at {{visit_time}}.',
  array['name','service','visit_date','visit_time'],
  '[{"type":"url","text":"Open request","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","service":"AC servicing","visit_date":"10 Dec","visit_time":"10:00 AM"}'::jsonb,
  'both', 'inspection_reminder', null, 'draft'
),
(
  'askalert_change_request', 'en', 'UTILITY',
  'Hi {{name}}, {{vendor_first_name}} asks for {{amount}} more for extra work on {{service}}. Open the request to approve or decline.',
  array['name','vendor_first_name','amount','service'],
  '[{"type":"url","text":"Review request","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","vendor_first_name":"Chidi","amount":"NGN 8,000","service":"AC servicing"}'::jsonb,
  'buyer', 'change_request', null, 'draft'
),
(
  'askalert_job_done_confirm', 'en', 'UTILITY',
  'Hi {{name}}, {{vendor_first_name}} marked your {{service}} job as done. Please confirm it, or report an issue, in the app.',
  array['name','vendor_first_name','service'],
  '[{"type":"url","text":"Confirm or report","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","vendor_first_name":"Chidi","service":"AC servicing"}'::jsonb,
  'buyer', 'job_done_confirm', null, 'draft'
)
on conflict (name, language_code) do nothing;

-- ---------------------------------------------------------------------------
-- 6. Vendor quoting on WhatsApp: what the service allows, and sending the quote.
--    The buyer's ceiling and target price are not read or returned anywhere here.
-- ---------------------------------------------------------------------------
create or replace function public.booking_wa_quote_options(p_user_id uuid, p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req   public.requests;
  v_lead  public.vendor_leads;
  v_slug  text;
  v_rules jsonb;
  v_pol   text;
begin
  select * into v_lead from public.vendor_leads where id = p_lead_id;
  if not found or not exists (
    select 1 from public.vendor_profiles vp where vp.id = v_lead.vendor_profile_id and vp.user_id = p_user_id) then
    return jsonb_build_object('status', 'error', 'code', 'not_authorised');
  end if;
  select * into v_req from public.requests where id = v_lead.request_id;
  select ri.service_slug into v_slug
    from public.request_items ri where ri.request_id = v_req.id order by ri.sort_order limit 1;
  v_rules := public.catalog_inspection_rules(coalesce(v_slug, ''), v_req.category_slug);
  v_pol := v_rules->>'inspection_policy';
  return jsonb_build_object(
    'status', 'ok',
    'policy', v_pol,
    'allow_fixed', v_pol <> 'required',
    'allow_inspection', v_pol <> 'none',
    'fee_min_minor', (v_rules->>'fee_min_minor')::integer,
    'fee_max_minor', (v_rules->>'fee_max_minor')::integer,
    'fee_default_minor', (v_rules->>'fee_default_minor')::integer
  );
end;
$$;
revoke all on function public.booking_wa_quote_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_wa_quote_options(uuid, uuid) to service_role;

create or replace function public.booking_wa_send_quote(
  p_user_id      uuid,
  p_lead_id      uuid,
  p_type         text,          -- 'fixed' | 'inspection'
  p_amount_minor integer,
  p_breakdown    jsonb,
  p_token_hash   text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
  v_opt jsonb;
begin
  if exists (select 1 from public.booking_wa_taps where token_hash = p_token_hash) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if p_type not in ('fixed', 'inspection') then
    return jsonb_build_object('status', 'error', 'code', 'invalid_type');
  end if;
  v_opt := public.booking_wa_quote_options(p_user_id, p_lead_id);
  if v_opt->>'status' <> 'ok' then
    return v_opt;
  end if;
  if (p_type = 'fixed' and not (v_opt->>'allow_fixed')::boolean)
     or (p_type = 'inspection' and not (v_opt->>'allow_inspection')::boolean) then
    return jsonb_build_object('status', 'error', 'code', 'type_not_allowed');
  end if;
  if p_type = 'inspection' and (p_amount_minor < (v_opt->>'fee_min_minor')::integer
     or p_amount_minor > (v_opt->>'fee_max_minor')::integer) then
    return jsonb_build_object('status', 'error', 'code', 'fee_out_of_range',
      'min_minor', (v_opt->>'fee_min_minor')::integer, 'max_minor', (v_opt->>'fee_max_minor')::integer);
  end if;
  begin
    v_res := public.vendor_send_quote_internal(
      p_lead_id,
      case p_type when 'inspection' then 'inspection_offer' else 'custom' end,
      p_amount_minor,
      coalesce(p_breakdown, '{}'::jsonb),
      '',
      null,
      48,
      'whatsapp',
      p_user_id);
  exception when others then
    return jsonb_build_object('status', 'error', 'code',
      coalesce(nullif(split_part(sqlerrm, ' ', 1), ''), 'failed'), 'message', left(sqlerrm, 120));
  end;
  insert into public.booking_wa_taps (token_hash, lead_id, user_id, action, result)
  values (p_token_hash, p_lead_id, p_user_id, 'send_quote:' || p_type, jsonb_build_object('status', 'ok'))
  on conflict (token_hash) do nothing;
  return jsonb_build_object('status', 'ok');
end;
$$;
revoke all on function public.booking_wa_send_quote(uuid, uuid, text, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.booking_wa_send_quote(uuid, uuid, text, integer, jsonb, text) to service_role;
