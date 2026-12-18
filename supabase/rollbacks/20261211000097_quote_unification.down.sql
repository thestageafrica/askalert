-- Down for 20261211000097_quote_unification.sql
-- Quotes already sent keep their data. The one-open-quote-per-lead rule comes back, so a lead that now
-- holds both a job price and an inspection offer must be settled first (withdraw one of them).

do $$
begin
  if exists (
    select 1 from public.quotes
     where status not in ('withdrawn', 'declined', 'expired')
     group by lead_id having count(*) > 1
  ) then
    raise exception 'rollback_blocked: a lead has two open quotes; withdraw one first';
  end if;
end $$;

drop function if exists public.buyer_list_request_timeline(uuid);
alter function public.buyer_list_request_timeline_pre97(uuid) rename to buyer_list_request_timeline;
revoke all on function public.buyer_list_request_timeline(uuid) from public, anon;
grant execute on function public.buyer_list_request_timeline(uuid) to authenticated;

create or replace function public.request_events_buyer_fanout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_milestone text;
begin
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

drop function if exists public.vendor_revise_quote(uuid, integer, jsonb, text, text);
alter function public.vendor_revise_quote_pre97(uuid, integer, jsonb, text, text) rename to vendor_revise_quote;
revoke all on function public.vendor_revise_quote(uuid, integer, jsonb, text, text) from public, anon;
grant execute on function public.vendor_revise_quote(uuid, integer, jsonb, text, text) to authenticated;

drop trigger if exists quotes_clean_lines on public.quotes;
drop function if exists public.quotes_clean_lines();

drop index if exists public.quotes_one_open_job_price_per_lead_idx;
drop index if exists public.quotes_one_open_inspection_offer_per_lead_idx;
create unique index if not exists quotes_one_open_per_lead_idx
  on public.quotes (lead_id)
  where status not in ('withdrawn', 'declined', 'expired');

drop trigger if exists booking_job_quotes_mark_lead_quoted on public.booking_job_quotes;
drop function if exists public.booking_job_quotes_mark_lead_quoted();
drop trigger if exists quotes_mark_lead_quoted on public.quotes;
drop function if exists public.quotes_mark_lead_quoted();
drop function if exists public.vendor_lead_mark_quoted(uuid);
