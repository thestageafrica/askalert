-- Choose on WhatsApp books only the offer that is still the current open one.
--
-- A buyer tapped "Choose 1" on a "Your top options" message sent hours earlier and it booked an inspection. Now every Choose
-- is checked before anything is booked:
--   * the offer is still open (not withdrawn, declined or expired, and valid_until has not passed),
--   * it was not revised after the message was sent (a newer quote_revisions row),
--   * the request is not already booked, in progress, completed, closed or cancelled,
--   * the message is the newest options message for the request.
-- A button now names the quote it showed and the time the message was built: bf:choose:<request>:<n>:<quote>:<unix seconds>.
-- The drain records that list (service_record_quote_list) when it queues the message. A button in the old shape has no quote or
-- time: its offer is still checked, but "newest list" cannot be known for it.
-- A refused Choose books nothing and answers {ok:false, reason:'offer_changed', why:<code>}; the bot says the offer has changed.
-- A repeated tap on the offer that was already accepted still returns the booking, as before.
-- No amount, rate, fee or payment logic changes. Down: supabase/rollbacks/20261211000111_stale_choose_guard.down.sql

-- The newest options message for a request: its quotes and the moment it was built.
create or replace function public.service_record_quote_list(p_request_id uuid, p_quote_ids uuid[], p_sent_at_ms bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Never move the stamp back: a late write for an older message must not make it the newest.
  update public.requests r
     set buyer_feedback = coalesce(r.buyer_feedback, '{}'::jsonb)
       || jsonb_build_object('quoteCardIds', to_jsonb(p_quote_ids[1:3]), 'quoteCardsAtMs', p_sent_at_ms)
   where r.id = p_request_id
     and coalesce((r.buyer_feedback->>'quoteCardsAtMs')::bigint, 0) <= p_sent_at_ms;
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.service_record_quote_list(uuid, uuid[], bigint) from public, anon, authenticated;
grant execute on function public.service_record_quote_list(uuid, uuid[], bigint) to service_role;

-- The rename runs once. If this file is run again the earlier body is already kept under the _pre111 name.
do $$
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'service_buyer_accept_quote_choice_pre111') then
    alter function public.service_buyer_accept_quote_choice(uuid, int, uuid) rename to service_buyer_accept_quote_choice_pre111;
  else
    -- Run again after migration 107 was put back (the test harness does this): its copy of the three-argument function would
    -- sit beside the new one and make a call ambiguous. The earlier body is already kept as _pre111.
    drop function if exists public.service_buyer_accept_quote_choice(uuid, int, uuid);
  end if;
end;
$$;
revoke all on function public.service_buyer_accept_quote_choice_pre111(uuid, int, uuid) from public, anon, authenticated;
grant execute on function public.service_buyer_accept_quote_choice_pre111(uuid, int, uuid) to service_role;

drop function if exists public.service_buyer_accept_quote_choice(uuid, int, uuid, uuid, bigint);
create or replace function public.service_buyer_accept_quote_choice(
  p_request_id uuid,
  p_choice int,
  p_buyer_user_id uuid,
  p_quote_id uuid default null,
  p_list_at_s bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req     public.requests;
  v_ids     jsonb;
  v_quote   public.quotes;
  v_quote_id uuid;
  v_stamp_ms bigint;
  v_now     timestamptz := timezone('utc', now());
  v_why     text;
  v_res     jsonb;
  v_notice  text;
  v_split   jsonb;
  v_inspection boolean;
begin
  if p_choice < 1 or p_choice > 3 then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from p_buyer_user_id then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_ids := v_req.buyer_feedback->'quoteCardIds';
  v_stamp_ms := nullif(v_req.buyer_feedback->>'quoteCardsAtMs', '')::bigint;

  -- Which offer is the buyer choosing? The button names it; an old-shape button is resolved as the database always did.
  if p_quote_id is not null then
    v_quote_id := p_quote_id;
  elsif v_ids is not null and jsonb_typeof(v_ids) = 'array' and jsonb_array_length(v_ids) >= p_choice then
    v_quote_id := (v_ids ->> (p_choice - 1))::uuid;
  else
    select q.id into v_quote_id
      from public.quotes q
     where q.request_id = p_request_id and q.status in ('sent', 'viewed', 'countered')
     order by q.amount_minor asc, q.created_at asc
     offset (p_choice - 1) limit 1;
  end if;
  if v_quote_id is null then
    return jsonb_build_object('ok', false, 'reason', 'offer_changed', 'why', 'no_offer');
  end if;

  select * into v_quote from public.quotes where id = v_quote_id;
  if not found or v_quote.request_id <> p_request_id then
    return jsonb_build_object('ok', false, 'reason', 'offer_changed', 'why', 'no_offer');
  end if;

  -- The offer that was already accepted: a repeated tap returns the booking and gives no second notice.
  if v_quote.status = 'accepted' then
    return public.service_buyer_accept_quote_choice_pre111(p_request_id, p_choice, p_buyer_user_id) || jsonb_build_object('ok', true);
  end if;

  v_why := case
    when v_req.lifecycle in ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED') then 'request_closed'
    when v_quote.status = 'withdrawn' then 'withdrawn'
    when v_quote.status in ('expired', 'declined') then 'expired'
    when v_quote.status not in ('sent', 'viewed', 'countered') then 'not_open'
    when v_quote.valid_until is not null and v_quote.valid_until < v_now then 'expired'
    -- Revised after the message was built.
    when p_list_at_s is not null and exists (
      select 1 from public.quote_revisions qr
       where qr.quote_id = v_quote.id and qr.revision > 1 and qr.created_at > to_timestamp(p_list_at_s)
    ) then 'revised'
    -- An older options message: a newer one has been sent since.
    when p_list_at_s is not null and v_stamp_ms is not null and p_list_at_s < v_stamp_ms / 1000 then 'older_list'
    -- The newest message: the button must be the one at that place in it.
    when p_list_at_s is not null and v_stamp_ms is not null and p_list_at_s = v_stamp_ms / 1000
         and (v_ids is null or jsonb_typeof(v_ids) <> 'array' or (v_ids ->> (p_choice - 1)) is distinct from v_quote.id::text) then 'older_list'
    else null
  end;
  if v_why is not null then
    return jsonb_build_object('ok', false, 'reason', 'offer_changed', 'why', v_why);
  end if;

  -- Still the current open offer: the same booking as before.
  v_res := public.service_buyer_accept_quote_choice_pre111(p_request_id, p_choice, p_buyer_user_id) || jsonb_build_object('ok', true);

  -- Wording only. When the checkout total adds VAT on top of the amount named here, the WhatsApp message says so, so the higher
  -- amount at payment is no surprise. The same split_payment the checkout uses decides whether VAT is added; no amount, rate
  -- or fee is calculated or changed here, and the in-app notice, which opens the checkout with its VAT line, is untouched.
  v_notice := v_res->>'notice';
  if v_notice is not null then
    v_inspection := v_res->>'inspection_booking_id' is not null;
    begin
      v_split := public.split_payment(v_quote.amount_minor, case when v_inspection then 'inspection_fee' else 'service_payment' end,
                                      row_to_json(public.get_active_rate_settings())::jsonb);
    exception when others then
      v_split := null;
    end;
    if coalesce((v_split->>'vat_on_top')::boolean, false) and coalesce((v_split->>'vat_minor')::integer, 0) > 0 then
      v_notice := case
        when v_inspection then regexp_replace(v_notice, 'Pay the (₦[0-9,]+(\.[0-9]+)?) inspection fee to confirm', 'Pay the inspection fee of \1 plus VAT to confirm')
        else regexp_replace(v_notice, 'Pay (₦[0-9,]+(\.[0-9]+)?) in the app', 'Pay \1 plus VAT in the app')
      end;
      v_res := v_res || jsonb_build_object('notice', v_notice);
    end if;
  end if;
  return v_res;
exception
  -- Booking rules underneath (vendor excluded, already booked, offer not pending) also mean the offer has changed.
  when sqlstate '22023' then
    if sqlerrm in ('already_booked', 'quote_not_acceptable', 'vendor_excluded', 'offer_not_pending', 'offer_missing') then
      return jsonb_build_object('ok', false, 'reason', 'offer_changed', 'why', sqlerrm);
    end if;
    raise;
end;
$$;
revoke all on function public.service_buyer_accept_quote_choice(uuid, int, uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.service_buyer_accept_quote_choice(uuid, int, uuid, uuid, bigint) to service_role;
