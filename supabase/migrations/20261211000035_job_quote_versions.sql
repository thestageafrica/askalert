-- =============================================================================
-- The job price after a visit becomes an itemised quote with versions.
--  * The vendor sends lines (name and price) and a note. The server adds up the total.
--  * Every send or edit is a new version. An edit moves the booking's state version, so a buyer
--    looking at the old price cannot accept or pay it by mistake.
--  * The buyer can ask for changes (three times). Both sides see the current and previous version.
--  * When the buyer accepts (or the vendor accepts the buyer's counter offer) that version is frozen
--    and is what the invoice shows. After that the price cannot be edited; extra work is a new request.
-- Lines and notes pass the contact filter. WhatsApp's single price still works and becomes one line.
-- Down: supabase/rollbacks/20261211000035_job_quote_versions.down.sql
-- =============================================================================

create table if not exists public.booking_job_quotes (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  version     integer not null check (version >= 1),
  items       jsonb not null,
  total_minor integer not null check (total_minor > 0),
  note        text not null default '',
  status      text not null default 'sent'
    check (status in ('sent', 'changes_requested', 'accepted', 'declined', 'superseded')),
  change_note text,
  sent_at     timestamptz not null default timezone('utc', now()),
  accepted_at timestamptz,
  unique (booking_id, version)
);
alter table public.booking_job_quotes enable row level security;
grant select, insert, update, delete on public.booking_job_quotes to service_role;

-- What was sent is never rewritten, and an accepted version never changes at all.
create or replace function public.booking_job_quote_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'accepted'
     or new.items is distinct from old.items or new.total_minor is distinct from old.total_minor
     or new.note is distinct from old.note or new.version is distinct from old.version
     or new.booking_id is distinct from old.booking_id then
    raise exception 'quote_version_frozen' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists booking_job_quotes_guard on public.booking_job_quotes;
create trigger booking_job_quotes_guard before update on public.booking_job_quotes
  for each row execute function public.booking_job_quote_guard();

create or replace function public.booking_job_quote_record(p_booking_id uuid, p_items jsonb, p_total integer, p_note text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version integer;
begin
  update public.booking_job_quotes set status = 'superseded'
   where booking_id = p_booking_id and status in ('sent', 'changes_requested');
  select coalesce(max(version), 0) + 1 into v_version from public.booking_job_quotes where booking_id = p_booking_id;
  insert into public.booking_job_quotes (booking_id, version, items, total_minor, note)
  values (p_booking_id, v_version, p_items, p_total, coalesce(p_note, ''));
  return v_version;
end;
$$;
revoke all on function public.booking_job_quote_record(uuid, jsonb, integer, text) from public, anon, authenticated;

alter function public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text)
  rename to booking_vendor_send_job_price_v1;
revoke all on function public.booking_vendor_send_job_price_v1(uuid, integer, integer, boolean, boolean, text)
  from public, anon, authenticated;

-- A single price (WhatsApp, or an older screen) is kept as a one-line quote.
create or replace function public.booking_vendor_send_job_price(
  p_booking_id uuid, p_state_version integer, p_job_price_minor integer,
  p_includes_mats boolean default false, p_includes_transport boolean default false, p_conditions text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text := left(public.mask_contact_text(btrim(coalesce(p_conditions, ''))), 1000);
  v_res  jsonb;
begin
  v_res := public.booking_vendor_send_job_price_v1(p_booking_id, p_state_version, p_job_price_minor,
    p_includes_mats, p_includes_transport, v_note);
  return v_res || jsonb_build_object('quote_version', public.booking_job_quote_record(p_booking_id,
    jsonb_build_array(jsonb_build_object('name', 'Job price', 'amount_minor', p_job_price_minor)),
    p_job_price_minor, v_note));
end;
$$;
revoke all on function public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text) from public, anon;
grant execute on function public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text) to authenticated;

create or replace function public.booking_vendor_send_job_quote(
  p_booking_id uuid, p_state_version integer, p_items jsonb, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item   jsonb;
  v_name   text;
  v_amount numeric;
  v_total  bigint := 0;
  v_items  jsonb := '[]'::jsonb;
  v_note   text := left(public.mask_contact_text(btrim(coalesce(p_note, ''))), 1000);
  v_res    jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 30 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_name := left(public.mask_contact_text(btrim(coalesce(v_item->>'name', ''))), 80);
    if jsonb_typeof(v_item->'amount_minor') is distinct from 'number' or v_name = '' then
      raise exception 'invalid_items' using errcode = '22023';
    end if;
    v_amount := (v_item->>'amount_minor')::numeric;
    if v_amount <= 0 or v_amount <> trunc(v_amount) or v_amount > 2000000000 then
      raise exception 'invalid_items' using errcode = '22023';
    end if;
    v_total := v_total + v_amount::bigint;
    v_items := v_items || jsonb_build_array(jsonb_build_object('name', v_name, 'amount_minor', v_amount::integer));
  end loop;
  if v_total > 2000000000 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  -- Who may send, the stage and the screen's age are checked here.
  v_res := public.booking_vendor_send_job_price_v1(p_booking_id, p_state_version, v_total::integer, false, false, v_note);
  return v_res || jsonb_build_object('quote_version',
    public.booking_job_quote_record(p_booking_id, v_items, v_total::integer, v_note));
end;
$$;
revoke all on function public.booking_vendor_send_job_quote(uuid, integer, jsonb, text) from public, anon;
grant execute on function public.booking_vendor_send_job_quote(uuid, integer, jsonb, text) to authenticated;

create or replace function public.booking_buyer_request_quote_changes(
  p_booking_id uuid, p_state_version integer, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  b      public.bookings;
  q      public.booking_job_quotes;
  v_note text := left(public.mask_contact_text(btrim(coalesce(p_note, ''))), 500);
  v_used integer;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if b.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if b.current_stage <> 'job_price' or b.job_price_minor is null or b.job_counter_status = 'proposed' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_state_version is distinct from b.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;
  if char_length(v_note) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into q from public.booking_job_quotes where booking_id = b.id order by version desc limit 1 for update;
  if not found or q.status <> 'sent' then
    raise exception 'changes_already_requested' using errcode = '22023';
  end if;
  select count(*) into v_used from public.booking_job_quotes where booking_id = b.id and change_note is not null;
  if v_used >= 3 then
    raise exception 'change_limit_reached' using errcode = '22023';
  end if;

  update public.booking_job_quotes set status = 'changes_requested', change_note = v_note where id = q.id;
  update public.bookings set state_version = state_version + 1, updated_at = timezone('utc', now()) where id = b.id;
  perform public.booking_write_event(b.id, 'job_quote_changes_requested', 'buyer', null,
    jsonb_build_object('version', q.version, 'note', v_note), 'quote_changes:' || q.id::text);
  perform public.notify_vendor_booking_event(b.vendor_user_id, 'booking_job_quote_changes',
    'The buyer asked for price changes', 'Open the booking to read what they asked for and edit your price.',
    '/vendor/bookings/detail/?id=' || b.id::text, jsonb_build_object('booking_id', b.id));
  return jsonb_build_object('ok', true, 'state_version', b.state_version + 1);
end;
$$;
revoke all on function public.booking_buyer_request_quote_changes(uuid, integer, text) from public, anon;
grant execute on function public.booking_buyer_request_quote_changes(uuid, integer, text) to authenticated;

-- Leaving the job price stage settles the latest version.
create or replace function public.booking_job_quote_settle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  q public.booking_job_quotes;
begin
  if old.current_stage <> 'job_price' or new.current_stage in ('job_price', 'disputed') then
    return new;
  end if;
  select * into q from public.booking_job_quotes
   where booking_id = new.id and status in ('sent', 'changes_requested') order by version desc limit 1;
  if not found then
    return new;
  end if;
  if new.current_stage in ('cancelled', 'expired') then
    update public.booking_job_quotes set status = 'declined' where id = q.id;
  elsif new.job_price_minor is distinct from q.total_minor then
    -- The agreed counter offer: the lines stay, with one line for the change in price.
    update public.booking_job_quotes set status = 'superseded' where id = q.id;
    insert into public.booking_job_quotes (booking_id, version, items, total_minor, note, status, accepted_at)
    values (new.id, q.version + 1,
      q.items || jsonb_build_array(jsonb_build_object('name', 'Agreed price change', 'amount_minor', new.job_price_minor - q.total_minor)),
      new.job_price_minor, q.note, 'accepted', timezone('utc', now()));
  else
    update public.booking_job_quotes set status = 'accepted', accepted_at = timezone('utc', now()) where id = q.id;
  end if;
  return new;
end;
$$;
revoke all on function public.booking_job_quote_settle() from public, anon, authenticated;
drop trigger if exists booking_job_quote_settle on public.bookings;
create trigger booking_job_quote_settle after update of current_stage on public.bookings
  for each row execute function public.booking_job_quote_settle();

create or replace function public.booking_job_quote_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('version', q.version, 'status', q.status, 'items', q.items, 'total_minor', q.total_minor,
                            'note', q.note, 'change_note', q.change_note, 'sent_at', q.sent_at, 'accepted_at', q.accepted_at)
    from public.booking_job_quotes q where q.id = p_id;
$$;
revoke all on function public.booking_job_quote_json(uuid) from public, anon, authenticated;

-- The plan carries the current and previous version and offers the two new actions.
alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre35;
revoke all on function public.get_booking_plan_pre35(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre35(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan   jsonb := public.get_booking_plan_pre35(p_booking_id);
  b        public.bookings;
  q        public.booking_job_quotes;
  v_prev   uuid;
  v_note   text;
  v_left   integer;
  v_action jsonb;
  v_role   text;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into q from public.booking_job_quotes where booking_id = p_booking_id order by version desc limit 1;
  if not found then
    return v_plan || jsonb_build_object('job_quote', null);
  end if;
  select id into v_prev from public.booking_job_quotes
   where booking_id = p_booking_id and version < q.version order by version desc limit 1;
  -- The last thing the buyer asked for, even after the vendor answered it with a new version.
  select change_note into v_note from public.booking_job_quotes
   where booking_id = p_booking_id and change_note is not null order by version desc limit 1;
  select greatest(3 - count(*), 0)::integer into v_left from public.booking_job_quotes
   where booking_id = p_booking_id and change_note is not null;

  v_action := v_plan->'next_action';
  v_role := v_plan->>'caller_role';
  if b.current_stage = 'job_price' and b.job_price_minor is not null and b.job_counter_status <> 'proposed'
     and jsonb_typeof(v_action) = 'object' then
    if v_role = 'buyer' then
      v_action := jsonb_set(v_action, '{secondary}', coalesce(v_action->'secondary', '[]'::jsonb) || jsonb_build_array(
        case when q.status = 'changes_requested'
               then jsonb_build_object('key', 'request_quote_changes', 'disabled', true, 'disabled_reason', 'changes_already_requested')
             when v_left = 0
               then jsonb_build_object('key', 'request_quote_changes', 'disabled', true, 'disabled_reason', 'change_limit_reached')
             else jsonb_build_object('key', 'request_quote_changes') end));
    elsif v_role = 'vendor' then
      if q.status = 'changes_requested' then
        v_action := jsonb_build_object('key', 'revise_job_quote');
      else
        v_action := jsonb_set(v_action, '{secondary}', coalesce(v_action->'secondary', '[]'::jsonb)
          || jsonb_build_array(jsonb_build_object('key', 'revise_job_quote')));
      end if;
    end if;
  end if;

  return v_plan || jsonb_build_object(
    'next_action', v_action,
    'job_quote', public.booking_job_quote_json(q.id) || jsonb_build_object(
      'change_note', v_note, 'changes_left', v_left,
      'previous', case when v_prev is not null then public.booking_job_quote_json(v_prev) end));
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- The invoice for the job shows the accepted version's lines.
alter function public.get_payment_invoice(uuid) rename to get_payment_invoice_pre35;
revoke all on function public.get_payment_invoice_pre35(uuid) from public, anon, authenticated;
grant execute on function public.get_payment_invoice_pre35(uuid) to service_role;

create or replace function public.get_payment_invoice(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv jsonb := public.get_payment_invoice_pre35(p_payment_id);
  v_id  uuid;
begin
  -- The call above has already checked who may see this invoice.
  select q.id into v_id
    from public.payments p
    join public.booking_job_quotes q on q.status = 'accepted'
     and q.booking_id = coalesce(p.booking_id,
           (select ib.booking_id from public.inspection_bookings ib where ib.id = p.inspection_booking_id))
   where p.id = p_payment_id and p.purpose in ('inspection_balance', 'service_payment', 'job_balance')
   order by q.version desc limit 1;
  return v_inv || jsonb_build_object('job_quote', case when v_id is not null then public.booking_job_quote_json(v_id) end);
end;
$$;
revoke all on function public.get_payment_invoice(uuid) from public, anon;
grant execute on function public.get_payment_invoice(uuid) to authenticated;
