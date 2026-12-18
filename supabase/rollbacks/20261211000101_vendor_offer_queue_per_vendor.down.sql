-- Back to one waiting notice per request, milestone and channel. Where several vendors' offers wait together, the
-- oldest keeps its place and the others are closed (skipped, rolled_back) so the old index can be built.
drop index if exists public.buyer_update_deliveries_offer_queued_uniq;
drop index if exists public.buyer_update_deliveries_queued_uniq;

with ranked as (
  select id, row_number() over (partition by request_id, channel order by created_at, id) as rn
    from public.buyer_update_deliveries
   where status = 'queued' and milestone = 'vendor_offer'
)
update public.buyer_update_deliveries d
   set status = 'skipped', reason = 'rolled_back', updated_at = timezone('utc', now())
  from ranked r
 where d.id = r.id and r.rn > 1;

create unique index buyer_update_deliveries_queued_uniq
  on public.buyer_update_deliveries (request_id, milestone, channel)
  where status = 'queued';
