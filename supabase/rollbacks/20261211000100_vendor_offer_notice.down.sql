-- Back to migration 97's fan-out; waiting vendor_offer notices are closed so nothing is sent after the rollback.
update public.buyer_update_deliveries set status = 'skipped', reason = 'rolled_back' where milestone = 'vendor_offer' and status = 'queued';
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
drop function if exists public.buyer_fanout_vendor_offer(uuid, jsonb);
