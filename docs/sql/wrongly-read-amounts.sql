-- Read only. Counts and statuses only: no ids, names, phone numbers or message text.
-- Needs public.money_read (migration 181). It flags rows to look at by hand; it cannot prove a figure was misread.
-- A figure is checked against the vendor's own words: the quote's note, and the vendor's chat messages on the same
-- request in the 30 minutes before the quote.
begin transaction read only;

with q as (
  select q.id, q.status, q.amount_minor, q.created_by_channel,
         nullif(btrim(q.message), '') as note,
         q.request_id, q.vendor_profile_id, q.created_at
    from public.quotes q
),
said as (
  select q.id, public.money_read(q.note) as r from q where q.note is not null
  union all
  select q.id, public.money_read(m.body) as r
    from q
    join public.conversations c on c.request_id = q.request_id
    join public.conversation_participants cp
      on cp.conversation_id = c.id and cp.role = 'vendor' and cp.vendor_profile_id = q.vendor_profile_id
    join public.messages m
      on m.conversation_id = c.id and m.sender_role = 'vendor'
     and m.created_at between q.created_at - interval '30 minutes' and q.created_at
),
verdict as (
  select q.id,
         case
           when bool_or((s.r ->> 'status') <> 'none' and (s.r -> 'amounts') @> to_jsonb(q.amount_minor)) then 'matches_vendor_words'
           when bool_or(s.r ->> 'status' = 'one') then 'differs_from_vendor_words'
           when bool_or(s.r ->> 'status' = 'ambiguous') then 'several_amounts_none_matches'
           else 'no_text_to_check'
         end as verdict
    from q left join said s on s.id = q.id
   group by q.id, q.amount_minor
)
select 'quote' as record, q.status::text as status, q.created_by_channel as channel, v.verdict, count(*) as n
  from q join verdict v on v.id = q.id
 group by 1, 2, 3, 4
union all
select 'booking', b.status::text, q.created_by_channel, v.verdict, count(*)
  from public.bookings b
  join public.quotes q on q.offer_id = b.offer_id
  join verdict v on v.id = q.id
 group by 1, 2, 3, 4
 order by 1, 2, 3, 4;

rollback;
