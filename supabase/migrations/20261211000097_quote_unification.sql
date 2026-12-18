-- =============================================================================
-- One quote experience, two stores kept.
--  * Lead status is a database rule: any new or revised quote or inspection offer, from any channel,
--    and any booking job price, moves a lead that is still new (sent or viewed) to quoted. It never
--    moves a lead backwards.
--  * One job-price quote and one inspection offer per lead can be open at the same time (before, one
--    open quote of any kind per lead).
--  * Lines sent with a quote ({"lines":[{"name","amount_minor"}]}) are cleaned of contact details and
--    must add up to the amount.
--  * A revision is an update: it records one event marked as updated and changes the validity when the
--    vendor chose one. The buyer's timeline reads "Quote updated", never a second "Quote received".
-- Down: supabase/rollbacks/20261211000097_quote_unification.down.sql
-- =============================================================================

-- 1. Lead status, in one place --------------------------------------------------
create or replace function public.vendor_lead_mark_quoted(p_lead_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.vendor_leads
     set status = 'quoted', updated_at = timezone('utc', now())
   where id = p_lead_id
     and status in ('sent', 'viewed');
$$;
revoke all on function public.vendor_lead_mark_quoted(uuid) from public, anon, authenticated;
grant execute on function public.vendor_lead_mark_quoted(uuid) to service_role;

create or replace function public.quotes_mark_lead_quoted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.lead_id is not null and new.status in ('sent', 'viewed', 'countered', 'accepted') then
    perform public.vendor_lead_mark_quoted(new.lead_id);
  end if;
  return new;
end;
$$;
drop trigger if exists quotes_mark_lead_quoted on public.quotes;
create trigger quotes_mark_lead_quoted
  after insert or update of amount_minor, revision, status on public.quotes
  for each row execute function public.quotes_mark_lead_quoted();

create or replace function public.booking_job_quotes_mark_lead_quoted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead uuid;
begin
  select l.id into v_lead
    from public.bookings b
    join public.vendor_leads l on l.mission_id = b.mission_id and l.vendor_profile_id = b.vendor_profile_id
   where b.id = new.booking_id
   limit 1;
  if v_lead is not null then
    perform public.vendor_lead_mark_quoted(v_lead);
  end if;
  return new;
end;
$$;
drop trigger if exists booking_job_quotes_mark_lead_quoted on public.booking_job_quotes;
create trigger booking_job_quotes_mark_lead_quoted
  after insert on public.booking_job_quotes
  for each row execute function public.booking_job_quotes_mark_lead_quoted();

-- 2. One job price and one inspection offer per lead -----------------------------------
drop index if exists public.quotes_one_open_per_lead_idx;
create unique index if not exists quotes_one_open_job_price_per_lead_idx
  on public.quotes (lead_id)
  where status not in ('withdrawn', 'declined', 'expired') and kind <> 'inspection_offer';
create unique index if not exists quotes_one_open_inspection_offer_per_lead_idx
  on public.quotes (lead_id)
  where status not in ('withdrawn', 'declined', 'expired') and kind = 'inspection_offer';

-- 3. Lines: no contact details, and they add up -----------------------------------------
create or replace function public.quotes_clean_lines()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_lines jsonb;
  v_total bigint;
begin
  if jsonb_typeof(new.breakdown->'lines') is distinct from 'array' then
    return new;
  end if;
  if jsonb_array_length(new.breakdown->'lines') > 30 then
    raise exception 'too_many_quote_lines' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', left(public.mask_contact_text(btrim(l->>'name')), 80),
           'amount_minor', (l->>'amount_minor')::integer) order by ord), '[]'::jsonb),
         coalesce(sum((l->>'amount_minor')::bigint), 0)
    into v_lines, v_total
    from jsonb_array_elements(new.breakdown->'lines') with ordinality as t(l, ord)
   where btrim(coalesce(l->>'name', '')) <> ''
     and case when (l->>'amount_minor') ~ '^\d+$' then (l->>'amount_minor')::bigint else 0 end > 0;
  if jsonb_array_length(v_lines) = 0 or v_total <> new.amount_minor then
    raise exception 'quote_lines_total_mismatch' using errcode = '22023';
  end if;
  new.breakdown := jsonb_set(new.breakdown, '{lines}', v_lines);
  return new;
end;
$$;
drop trigger if exists quotes_clean_lines on public.quotes;
create trigger quotes_clean_lines
  before insert or update of breakdown, amount_minor on public.quotes
  for each row execute function public.quotes_clean_lines();

-- 4. A revision is an update ------------------------------------------------------------
alter function public.vendor_revise_quote(uuid, integer, jsonb, text, text)
  rename to vendor_revise_quote_pre95;
revoke all on function public.vendor_revise_quote_pre95(uuid, integer, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendor_revise_quote_pre95(uuid, integer, jsonb, text, text) to service_role;

create or replace function public.vendor_revise_quote(
  p_quote_id uuid,
  p_amount_minor integer,
  p_breakdown jsonb default '{}'::jsonb,
  p_message text default '',
  p_channel text default 'app'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res   jsonb := public.vendor_revise_quote_pre95(p_quote_id, p_amount_minor, p_breakdown, p_message, p_channel);
  v_q     public.quotes;
  v_hours integer;
begin
  select * into v_q from public.quotes where id = p_quote_id;
  v_hours := case when (coalesce(p_breakdown, '{}'::jsonb)->>'validHours') ~ '^\d{1,4}$'
                  then (p_breakdown->>'validHours')::integer end;
  if v_hours is not null and v_hours >= 1 then
    update public.quotes set valid_until = timezone('utc', now()) + make_interval(hours => v_hours)
     where id = p_quote_id;
  end if;
  perform public.request_record_event(
    v_q.request_id, 'quote_received', lower(coalesce(p_channel, 'app')), v_q.vendor_user_id,
    jsonb_build_object('quoteId', v_q.id, 'leadId', v_q.lead_id, 'kind', v_q.kind,
                       'amountMinor', p_amount_minor, 'updated', true, 'revision', (v_res->>'revision')::integer));
  return v_res;
end;
$$;
revoke all on function public.vendor_revise_quote(uuid, integer, jsonb, text, text) from public, anon;
grant execute on function public.vendor_revise_quote(uuid, integer, jsonb, text, text) to authenticated;

-- An update does not ping the buyer again.
create or replace function public.request_events_buyer_fanout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_milestone text;
begin
  if new.kind = 'quote_received' and new.data->>'updated' = 'true' then
    return new;
  end if;
  v_milestone := public.buyer_event_kind_to_milestone(new.kind);
  if v_milestone is null then
    return new;
  end if;
  if new.kind = 'quote_received' then
    if (select count(*) from public.request_events e
         where e.request_id = new.request_id and e.kind = 'quote_received' and e.id <> new.id) > 0 then
      if (select count(*) from public.quotes q
           where q.request_id = new.request_id and q.status in ('sent', 'viewed', 'countered')) >= 2 then
        perform public.buyer_fanout_milestone(new.request_id, 'quotes_ready', new.data, false);
      end if;
      return new;
    end if;
  end if;
  perform public.buyer_fanout_milestone(new.request_id, v_milestone, new.data, false);
  return new;
end;
$$;

-- 5. Timeline wording: first is received, later ones for the same lead and kind are updates ------
alter function public.buyer_list_request_timeline(uuid) rename to buyer_list_request_timeline_pre95;
revoke all on function public.buyer_list_request_timeline_pre95(uuid) from public, anon, authenticated;
grant execute on function public.buyer_list_request_timeline_pre95(uuid) to service_role;

create or replace function public.buyer_list_request_timeline(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v      jsonb := public.buyer_list_request_timeline_pre95(p_request_id);
  v_new  jsonb;
begin
  select coalesce(jsonb_agg(
           case when s.e->>'kind' = 'quote_received' then
             jsonb_set(s.e, '{label}', to_jsonb(
               case when s.is_inspection then 'Inspection offer' else 'Quote' end
               || case when (s.e#>>'{data,updated}') = 'true' or s.rn > 1 then ' updated' else ' received' end))
           else s.e end order by s.ord), '[]'::jsonb)
    into v_new
    from (
      select t.e, t.ord,
             coalesce((t.e#>>'{data,kind}') = 'inspection_offer', false) as is_inspection,
             row_number() over (
               partition by t.e->>'kind', coalesce(t.e#>>'{data,leadId}', t.e#>>'{data,quoteId}', ''),
                            coalesce((t.e#>>'{data,kind}') = 'inspection_offer', false)
               order by t.ord) as rn
        from jsonb_array_elements(v->'events') with ordinality as t(e, ord)
    ) s;
  return jsonb_set(v, '{events}', v_new);
end;
$$;
revoke all on function public.buyer_list_request_timeline(uuid) from public, anon;
grant execute on function public.buyer_list_request_timeline(uuid) to authenticated;
