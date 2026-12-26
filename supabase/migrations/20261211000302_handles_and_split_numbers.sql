-- Chat masking: short handle forms ("insta name", "snap - name") and a phone number split across two messages.

-- A phone number sent in two halves: the end of the sender's last message and the start of this one. Returns the new
-- message with its half hidden. Only an exact Nigerian mobile length counts, so prices, dates and house numbers pass.
create or replace function public.mask_split_number(p_conversation_id uuid, p_role text, p_body text)
returns text
language plpgsql
stable
-- Runs with the caller's rights: only the chat send and message trigger (and the server) may run it.
set search_path = public
as $$
declare
  v_prev text;
  v_tail text;
  v_lead text;
  v_head text;
  v_number text;
begin
  if p_body is null or p_role not in ('buyer', 'vendor') then
    return p_body;
  end if;
  v_lead := substring(p_body from '^[^0-9]*');
  v_head := substring(p_body from '^[^0-9]*((?:[0-9][ .()\-]*)*[0-9])');
  if v_head is null or char_length(v_lead) > 20 then
    return p_body;
  end if;
  if not exists (select 1 from public.conversations c where c.id = p_conversation_id and c.kind = 'buyer_vendor')
     or public.conversation_address_unlocked(p_conversation_id) then
    return p_body;
  end if;
  select coalesce(r.held_body, m.body) into v_prev
    from public.messages m
    left join public.moderation_reviews r on r.message_id = m.id
   where m.conversation_id = p_conversation_id and m.sender_role = p_role
     and m.created_at > now() - interval '30 minutes'
   order by m.seq desc nulls last, m.created_at desc
   limit 1;
  -- The digit run that ends the last message, allowing a few words after it.
  v_tail := substring(v_prev from '([0-9+][0-9 .()+\-]*)[^0-9]*$');
  if v_tail is null or char_length(substring(v_prev from '[^0-9]*$')) > 20 then
    return p_body;
  end if;
  v_tail := regexp_replace(v_tail, '[^0-9]', '', 'g');
  if char_length(v_tail) < 4 or v_tail !~ '^(0[789]|234)' then
    return p_body;
  end if;
  v_number := v_tail || regexp_replace(v_head, '[^0-9]', '', 'g');
  if v_number !~ '^(0[789][01][0-9]{8}|234(0)?[789][01][0-9]{8})$' then
    return p_body;
  end if;
  return v_lead || '[number hidden]' || substr(p_body, char_length(v_lead) + char_length(v_head) + 1);
end;
$$;
revoke all on function public.mask_split_number(uuid, text, text) from public, anon, authenticated;
grant execute on function public.mask_split_number(uuid, text, text) to service_role;

create or replace function public.mask_relay_contacts(p_text text)
returns text
language plpgsql
immutable
set search_path = public
as $fn$
declare
  t text := p_text;
  kept text[] := '{}';
  hit text;
  i int;
  -- Dates and ids look like digit runs. They are set aside and put back at the end.
  protect constant text := '(\y\d{1,2}[/.\-]\d{1,2}[/.\-](?:19|20)\d{2}\y|\y(?:19|20)\d{2}[/.\-]\d{1,2}[/.\-]\d{1,2}\y|\y[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\y)';
  word constant text := '(?:zero|nought|one|two|three|four|five|six|seven|eight|nine|oh)';
  d text;
  sep constant text := '(?:[\s.,;:/\\|*_+()\[\]''"\-–—]|dash|dot|slash|space|then|and){0,8}';
  provider constant text := '(?:gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|icloud|aol|protonmail|proton|zoho)';
  tld constant text := '(?:com|net|org|ng|uk|io|me|info|edu|gov|africa)';
  local constant text := '[a-z0-9][a-z0-9._+\-]*';
  at_any constant text := '(?:\s*[\(\[\{<]\s*(?:at|@)\s*[\)\]\}>]\s*|\s*@\s*|\s+at\s+)';
  dot_word constant text := '(?:\s*[\(\[\{<]\s*(?:dot|\.)\s*[\)\]\}>]\s*|\s+dot\s+)';
  dot_sign constant text := '(?:\s*[.,]\s*)';
  app constant text := '(?:whatsapp|whats\s+app|watsapp|telegram|instagram|insta|snapchat|ig|tg)';
  label constant text := '(?:handle|username|user\s+name|id|page)';
  -- Words that can follow "whatsapp is" without being a name.
  plain constant text := '(?:down|up|not|the|a|an|my|your|on|off|fine|ok|okay|working|same|available|open|there|here|this|that|faster|better|easier|slow|free|bad|good|broken|busy|for|to|and|or|is|now)';
  -- Words that follow "insta", "ig" or "snap" in ordinary talk.
  stop constant text := '(?:down|up|not|the|a|an|my|your|on|off|fine|ok|okay|working|same|available|open|there|here|this|that|faster|better|easier|slow|free|bad|good|broken|busy|for|to|and|or|is|na|now|pot|later|tomorrow|today|yesterday|page|story|stories|post|posts|reel|reels|photo|photos|picture|pictures|pics|shot|shots|video|videos|live|account|handle|username|number|message|chat|group|link|app|too|also|please|abeg|just|yet)';
begin
  if t is null or btrim(t) = '' then
    return t;
  end if;

  for hit in select m[1] from regexp_matches(t, protect, 'gi') as m loop
    kept := kept || hit;
    t := overlay(t placing chr(57344 + cardinality(kept)) from strpos(t, hit) for char_length(hit));
  end loop;

  -- Emails: "ada at gmail dot com", "ada (at) work [dot] ng", "ada @ gmail . com", "ada gmail.com".
  t := regexp_replace(t, '\y' || local || at_any || '[a-z0-9\-]+(?:' || dot_word || '[a-z0-9\-]+)*' || dot_word || tld || '\y',
    '[email hidden]', 'gi');
  t := regexp_replace(t, '\y' || local || at_any || provider || '(?:' || dot_sign || tld || '|\s+com)(?:' || dot_sign || 'ng|' || dot_sign || 'uk)?\y',
    '[email hidden]', 'gi');
  t := regexp_replace(t, '\y' || local || '\s*@\s*[a-z0-9\-]+' || dot_sign || tld || '(?:' || dot_sign || tld || ')?\y',
    '[email hidden]', 'gi');
  t := regexp_replace(t, '\y' || local || '\s+' || provider || '\.' || tld || '\y', '[email hidden]', 'gi');

  -- Handles: "IG: chidi_fix", "telegram username chidiworks", "my insta is chidi", "ig chidi.fix".
  t := regexp_replace(t, '\y' || app || '(?:\s+' || label || ')?\s*(?:[:=@]|\s-\s)\s*@?(?!' || plain || '\y)[a-z0-9._]{3,}', '[contact hidden]', 'gi');
  t := regexp_replace(t, '\y' || app || '\s+' || label || '(?:\s+is)?\s+@?(?!' || plain || '\y)[a-z0-9._]{3,}', '[contact hidden]', 'gi');
  t := regexp_replace(t, '\y(?:my|me\s+on)\s+' || app || '\s+(?:is|na)\s+@?(?!' || plain || '\y)[a-z0-9._]{3,}', '[contact hidden]', 'gi');
  t := regexp_replace(t, '\y' || app || '\s+(?:(?:is|as)\s+)?@?(?=[a-z0-9._]*(?:_|[a-z]\.[a-z]|[a-z][0-9]))[a-z][a-z0-9._]{2,}', '[contact hidden]', 'gi');
  t := regexp_replace(t, '\y(?:telegram|instagram|insta|snapchat)\s+as\s+@?(?!' || plain || '\y)[a-z0-9._]{3,}', '[contact hidden]', 'gi');

  -- "snap - name", "insta name", "my snap name": short forms, only where the next word is the name.
  t := regexp_replace(t, '\ysnap\s*(?:[:=@]|\s[\-–—]\s)\s*@?(?!' || stop || '\y)[a-z0-9._]{3,}', '[contact hidden]', 'gi');
  t := regexp_replace(t, '(\y(?:my|our|add|follow|me\s+on)\s+(?:insta|ig|snap)\s+(?:(?:is|na)\s+)?)@?(?!' || stop || '\y)[a-z0-9._]{3,}', '\1[contact hidden]', 'gi');
  t := regexp_replace(t, '(^\s*|[.!?,;:]\s*)(?:insta|ig|snap)\s+@?(?!' || stop || '\y)[a-z0-9._]{3,}(?=\s*(?:$|[.!?,;]))', '\1[contact hidden]', 'gi');

  -- Nigerian mobile numbers. They must start 0 or 234 and then 70, 80, 81, 90 or 91, which keeps prices,
  -- years, quantities and order numbers out.
  d := '(?:(?:double|triple)[\s\-]*)?(?:[0-9oli]|' || word || ')';
  t := regexp_replace(t,
    '(^|[^0-9a-z])(?:\+?\s*234' || sep || '(?:\(?0\)?' || sep || ')?|(?:0|o|zero|oh)' || sep || ')'
      || '(?:[789]|seven|eight|nine)' || sep || '(?:[01]|o|l|i|zero|one|oh)'
      || '(?:' || sep || d || '){7,9}(?![0-9a-z])',
    '\1[number hidden]', 'gi');
  -- Long runs written with letters in them, without the usual start: "8o3l234567".
  t := regexp_replace(t, '(^|[^0-9a-z])(?=[0-9oli]*[0-9][oli]+[0-9])[0-9][0-9oli]{8,}(?![0-9a-z])', '\1[number hidden]', 'gi');

  if cardinality(kept) > 0 then
    for i in 1 .. cardinality(kept) loop
      t := replace(t, chr(57344 + i), kept[i]);
    end loop;
  end if;
  return t;
end;
$fn$;
revoke all on function public.mask_relay_contacts(text) from public, anon, authenticated;
grant execute on function public.mask_relay_contacts(text) to service_role;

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
  v_open boolean := false;
begin
  if exists (select 1 from public.conversations c where c.id = p_conversation_id and c.kind = 'buyer_vendor') then
    v_open := public.conversation_address_unlocked(p_conversation_id);
    if not v_open then
      v_body := public.mask_street_address(p_body);
    end if;
    -- The caller's own seat decides whose earlier message counts.
    v_body := public.mask_split_number(p_conversation_id, coalesce(
      (select cp.role from public.conversation_participants cp
        where cp.conversation_id = p_conversation_id and cp.user_id = auth.uid() limit 1),
      p_sender_role), v_body);
  end if;
  -- Read by conversation_hub_mask_body; set for this send only.
  perform set_config('askalert.phone_open', case when v_open then 'on' else '' end, true);
  v_res := public.conversation_send_pre216(p_conversation_id, v_body, p_channel, p_sender_role);
  perform set_config('askalert.phone_open', '', true);
  if v_body is distinct from p_body and v_res ? 'message_id' then
    update public.messages set filtered = true where id = (v_res->>'message_id')::uuid;
    v_res := v_res || jsonb_build_object('filtered', true);
  end if;
  return v_res;
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

create or replace function public.messages_mask_address()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_masked text;
  v_booking uuid;
  v_text text;
  v_kept text[] := '{}';
  v_has_phone boolean := false;
begin
  if new.conversation_id is null or new.body is null or new.sender_role not in ('buyer', 'vendor', 'agent', 'bot') then
    return new;
  end if;
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_vendor') then
    return new;
  end if;
  -- A number already shared stays as stored, even if the booking has ended since.
  if tg_op = 'UPDATE' and new.body is not distinct from old.body and old.flags ? 'phone_shared' then
    return new;
  end if;
  v_booking := public.conversation_paid_booking(new.conversation_id);
  v_text := new.body;
  if v_booking is not null and new.sender_role in ('buyer', 'vendor') then
    select s.body, s.kept into v_text, v_kept from public.relay_set_aside_phones(new.body) s;
    v_has_phone := exists (select 1 from unnest(v_kept) k where k ~ '[0-9]');
  end if;
  -- Every other way in (WhatsApp, server inserts): the second half of a split number is hidden too.
  if tg_op = 'INSERT' then
    v_text := public.mask_split_number(new.conversation_id, new.sender_role, v_text);
  end if;
  v_masked := public.mask_relay_contacts(v_text);
  if v_booking is null then
    v_masked := public.mask_street_address(v_masked);
  end if;
  v_masked := public.relay_restore_phones(v_masked, v_kept);
  if v_has_phone then
    new.flags := coalesce(new.flags, '{}'::jsonb) || jsonb_build_object('phone_shared', v_booking);
  elsif tg_op = 'UPDATE' and new.body is distinct from old.body and new.body <> '' then
    new.flags := new.flags - 'phone_shared';
  end if;
  if v_masked is distinct from new.body then
    new.body := v_masked;
    new.filtered := true;
  end if;
  return new;
end;
$$;
revoke all on function public.messages_mask_address() from public, anon, authenticated;
