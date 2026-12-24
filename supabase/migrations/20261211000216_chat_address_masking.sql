-- =============================================================================
-- Street addresses stay out of Relay chats until the booking is paid.
--  * Deterministic patterns, no AI: house and plot numbers, streets, closes, estates, block and flat, landmarks.
--    Area names on their own (Lekki Phase 1, Victoria Island) stay.
--  * Applied before a message is sent, and again on every insert or edit of a buyer-vendor chat message.
--  * After payment a card with the visit time and address is posted once, and typed addresses are allowed.
--  * Nothing here logs message text or addresses.
-- Down: supabase/rollbacks/20261211000216_chat_address_masking.down.sql
-- =============================================================================

create or replace function public.mask_street_address(p_text text)
returns text
language plpgsql
immutable
set search_path = public
as $fn$
declare
  t text := p_text;
  mark constant text := '[address shared after booking]';
  -- Words that are never part of a street name: units, time, money and everyday words.
  stop constant text := '(?:minutes?|mins?|hours?|hrs|days?|weeks?|months?|years?|bedrooms?|bed|rooms?|am|pm|naira|units?|pieces|pcs|inch|inches|metres?|meters?|km|times|to|of|for|on|in|the|a|an|and|or|before|after|per|x|seater|bags?|litres?|liters?|hp|kva|people|guests|plates|way|is|are|be|at|by|from|with|this|that|my|your|our|their|his|her|we|i|you|it|will|can|should|not|no|more|left|each|extra|flash|hard|test|million|thousand|k|good|bad|new|old|big|small|main|same|whole|every|other|next|which|what|one|two|some|any|side)';
  nm text;
  cap constant text := '(?:(?!(?:The|This|That|My|Your|Our|A|An|No|On|In|At|By|Bad|Good|Is|Very|So|Too|Not|One|Any|Which|What|Same|Every|Each|Either|Other|Main|Please|Come|We|I|You|All|Half|Long|Real|Google|Flash|Hard|Test|Stay|Get|Keep|Be|Are|Will|Can|Its|It)\y)[A-Z][a-zA-Z''’\-]*\s+){1,3}';
  -- Amounts and durations after a number mean it is not a unit number.
  not_amount constant text := '(?!\s*(?:k\y|m\y|naira|million|thousand|,\d|\.\d|:\d|%|sqm|units?\y|pieces|pcs|hours?|days?|weeks?|months?|bags?|inch|per\y|x\y|times|am\y|pm\y|minutes?|mins|bed|rooms?))';
begin
  if t is null or btrim(t) = '' then
    return t;
  end if;
  nm := '(?:(?!' || stop || '\y)[a-z][a-z''’.\-]*)';

  -- "12 Admiralty Way", "No. 5 Bola Ajibola Street", "plot 3/4 Adewale close"
  t := regexp_replace(t,
    '(^|[^0-9a-z₦$.,:/\-])(?:(?:no|number|house|plot)\.?\s*#?\s*)?\d{1,4}[a-h]?(?:\s*/\s*\d{1,4})?\s*,?\s+(?:' || nm || '\s+){1,4}(?:street|str|st|close|crescent|cresent|road|rd|avenue|ave|drive|way|lane|boulevard|estate|terrace)\y\.?',
    '\1' || mark, 'gi');
  -- "Road 5", "Close 12"
  t := regexp_replace(t, '\y(?:road|avenue|street|crescent)\s+\d{1,3}[a-h]?\y' || not_amount, mark, 'gi');
  t := regexp_replace(t, '\yClose\s+\d{1,3}[A-H]?\y' || not_amount, mark, 'g');
  -- "house number 5", "plot 14", "block 4", "flat 3B"
  t := regexp_replace(t, '\y(?:flat|apartment|apt|suite|block|blk|house\s+(?:no\.?|number)|house\s*#|house)\s*[#.]?\s*\d{1,3}[a-h]?\y' || not_amount, mark, 'gi');
  t := regexp_replace(t, '\yplot\s*[#.]?\s*\d{1,4}[a-h]?\y' || not_amount, mark, 'gi');
  t := regexp_replace(t, '\y(?:[Bb]lock|BLOCK|[Ff]lat|FLAT)\s+[A-H]\y(?![a-zA-Z''])', mark, 'g');
  -- Named streets without a number: "Bola Ajibola street"
  t := regexp_replace(t, '\y(?:' || nm || '\s+){1,3}(?:street|crescent|avenue)\y', mark, 'gi');
  -- With capitals, the wider endings: "Admiralty Way", "Chevy View Estate"
  t := regexp_replace(t, '\y' || cap || '(?:Road|Rd|Close|Way|Drive|Lane|Estate|Boulevard)\y', mark, 'g');
  -- Well-known Lekki and Victoria Island roads typed in small letters
  t := regexp_replace(t,
    '\y(?:admiralty\s+(?:way|road)|adeola\s+odeku|ahmadu\s+bello\s+way|ozumba\s+mbadiwe|akin\s+adesola|adetokunbo\s+ademola|fola\s+osibo|freedom\s+way|bishop\s+aboyade\s+cole|ligali\s+ayorinde|idowu\s+taylor|saka\s+tinubu|ajose\s+adeogun|sanusi\s+fafunwa)\y',
    mark, 'gi');
  -- Landmarks: "opposite the Total filling station", "behind Shoprite", "Jakande bus stop"
  t := regexp_replace(t,
    '\y(?:opposite|behind|beside|adjacent(?:\s+to)?|next\s+(?:door\s+)?to)\s+(?:the\s+)?(?:' || nm || '\s+){0,3}(?:church|mosque|filling\s+station|petrol\s+station|police\s+station|bus\s*stop|school|bank|market|mall|plaza|hotel|hospital|pharmacy|supermarket|roundabout|junction|estate|tower|clinic|restaurant)\y',
    mark, 'gi');
  t := regexp_replace(t,
    '\y(?:[Oo]pposite|[Bb]ehind|[Bb]eside)\s+(?!(?:The|Schedule|Me|Him|Her|Us|Them|I|You)\y)[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*',
    mark, 'g');
  t := regexp_replace(t, '\y(?:' || nm || '\s+){1,2}bus\s*stop\y', mark, 'gi');

  -- One placeholder for one address written in several parts.
  return regexp_replace(t,
    '(\[address shared after booking\])(?:[\s,;\-]*(?:(?:off|in|at)\s+)?\[address shared after booking\])+', '\1', 'g');
end;
$fn$;
revoke all on function public.mask_street_address(text) from public, anon, authenticated;
grant execute on function public.mask_street_address(text) to service_role;

-- Paid: a paid payment (not a plan) for a booking or visit between this chat's buyer request and vendor.
create or replace function public.conversation_address_unlocked(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  with c as (
    select c.request_id, c.booking_id,
           (select p.vendor_profile_id from public.conversation_participants p
             where p.conversation_id = c.id and p.role = 'vendor' limit 1) as vendor_id
      from public.conversations c where c.id = p_conversation_id and c.kind = 'buyer_vendor'
  ), ib as (
    select i.id, i.booking_id from c join public.inspection_bookings i
      on i.request_id = c.request_id and i.vendor_profile_id = c.vendor_id
  ), b as (
    select bk.id, bk.status from public.bookings bk, c
     where bk.status <> 'cancelled'
       and (bk.id = c.booking_id
            or bk.id in (select ib.booking_id from ib)
            or (bk.vendor_profile_id = c.vendor_id
                and bk.quote_id in (select q.id from public.quotes q where q.request_id = c.request_id)))
  )
  select exists (select 1 from b where b.status in ('paid', 'completed'))
      or exists (select 1 from public.payments p
                  where p.status = 'paid' and p.purpose <> 'plan'
                    and (p.booking_id in (select b.id from b) or p.inspection_booking_id in (select ib.id from ib)));
$$;
revoke all on function public.conversation_address_unlocked(uuid) from public, anon, authenticated;
grant execute on function public.conversation_address_unlocked(uuid) to service_role;

create or replace function public.messages_mask_address()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_masked text;
begin
  if new.conversation_id is null or new.body is null or new.sender_role not in ('buyer', 'vendor', 'agent', 'bot') then
    return new;
  end if;
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_vendor')
     or public.conversation_address_unlocked(new.conversation_id) then
    return new;
  end if;
  v_masked := public.mask_street_address(new.body);
  if v_masked is distinct from new.body then
    new.body := v_masked;
    new.filtered := true;
  end if;
  return new;
end;
$$;
revoke all on function public.messages_mask_address() from public, anon, authenticated;
drop trigger if exists messages_mask_address on public.messages;
create trigger messages_mask_address before insert or update of body on public.messages
  for each row execute function public.messages_mask_address();

-- Mask before the older send steps, so previews, notices and review copies never hold the address either.
alter function public.conversation_send(uuid, text, text, text) rename to conversation_send_pre216;
revoke all on function public.conversation_send_pre216(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send_pre216(uuid, text, text, text) to service_role;

create or replace function public.conversation_send(
  p_conversation_id uuid,
  p_body text,
  p_channel text default 'in_app',
  p_sender_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_body text := p_body;
  v_res jsonb;
begin
  if exists (select 1 from public.conversations c where c.id = p_conversation_id and c.kind = 'buyer_vendor')
     and not public.conversation_address_unlocked(p_conversation_id) then
    v_body := public.mask_street_address(p_body);
  end if;
  v_res := public.conversation_send_pre216(p_conversation_id, v_body, p_channel, p_sender_role);
  if v_body is distinct from p_body and v_res ? 'message_id' then
    update public.messages set filtered = true where id = (v_res->>'message_id')::uuid;
    v_res := v_res || jsonb_build_object('filtered', true);
  end if;
  return v_res;
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

-- The card: once per chat and booking, when a payment becomes paid. It can never fail the payment.
create or replace function public.post_visit_address_card()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request uuid;
  v_vendor uuid;
  v_when timestamptz;
  v_conv uuid;
  v_key text;
  v_address text;
begin
  if new.status <> 'paid' or new.purpose = 'plan' or (tg_op = 'UPDATE' and old.status = 'paid') then
    return new;
  end if;
  begin
    select i.request_id, i.vendor_profile_id, i.scheduled_at into v_request, v_vendor, v_when
      from public.inspection_bookings i
     where i.id = new.inspection_booking_id or (new.booking_id is not null and i.booking_id = new.booking_id)
     order by (i.id = new.inspection_booking_id) desc nulls last limit 1;
    if new.booking_id is not null then
      select coalesce(v_request, q.request_id), coalesce(v_vendor, b.vendor_profile_id), coalesce(b.scheduled_at, v_when)
        into v_request, v_vendor, v_when
        from public.bookings b left join public.quotes q on q.id = b.quote_id
       where b.id = new.booking_id;
    end if;
    select c.id into v_conv
      from public.conversations c
      join public.conversation_participants p on p.conversation_id = c.id and p.role = 'vendor' and p.vendor_profile_id = v_vendor
     where c.kind = 'buyer_vendor' and c.request_id = v_request
     limit 1;
    if v_conv is null then
      return new;
    end if;
    v_key := coalesce(new.booking_id, new.inspection_booking_id)::text;
    perform pg_advisory_xact_lock(hashtextextended('address_card:' || v_conv::text, 0));
    if exists (select 1 from public.messages m where m.conversation_id = v_conv and m.flags->>'address_card' = v_key) then
      return new;
    end if;
    select public.mask_contact_text(nullif(btrim(coalesce(r.need_payload->'structured'->>'venueText', r.need_payload->>'venueText')), ''))
      into v_address from public.requests r where r.id = v_request;
    insert into public.messages (conversation_id, sender_role, channel, direction, kind, body, status, flags)
    values (v_conv, 'system', 'app', 'out', 'system',
            'Visit booked' || E'\n' ||
            'When: ' || coalesce(to_char(timezone('Africa/Lagos', v_when), 'Dy FMDD Mon YYYY, FMHH12:MI AM'), 'to be agreed') || E'\n' ||
            'Address: ' || coalesce(v_address, 'not given yet, you can now type it here'),
            'sent', jsonb_build_object('hub_channel', 'in_app', 'system', 'address_card', 'address_card', v_key));
    update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;
  exception when others then
    raise warning 'address_card_failed %', sqlstate;
  end;
  return new;
end;
$$;
revoke all on function public.post_visit_address_card() from public, anon, authenticated;
drop trigger if exists payments_post_address_card on public.payments;
create trigger payments_post_address_card after insert or update of status on public.payments
  for each row execute function public.post_visit_address_card();
