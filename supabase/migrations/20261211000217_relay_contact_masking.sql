-- =============================================================================
-- Contact details that slipped past the Relay mask. Deterministic patterns, no AI.
--  * Numbers written with o, l or I for digits, split by any punctuation or words, or spelled out, with 0 or +234.
--  * Emails written as "name at gmail dot com", with spaces or brackets, or without the @.
--  * WhatsApp, Telegram, Instagram and Snapchat handles.
--  * The rule check still sees the raw text first (migration 82); only what is delivered is masked here.
--  * Nothing here logs message text.
-- Down: supabase/rollbacks/20261211000217_relay_contact_masking.down.sql
-- =============================================================================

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

-- The chat mask, with the new patterns first so the older handle rule does not cut an email in half. Order and
-- booking references (AA-2026-000123) are set aside: the older number rule read their digits as a phone number.
create or replace function public.conversation_hub_mask_body(p_body text)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  t text := p_body;
  refs text[] := '{}';
  hit text;
  i int;
begin
  for hit in select m[1] from regexp_matches(coalesce(t, ''), '(\y[A-Z]{2,5}-20\d{2}-\d{4,6}\y)', 'g') as m loop
    refs := refs || hit;
    t := overlay(t placing chr(57600 + cardinality(refs)) from strpos(t, hit) for char_length(hit));
  end loop;
  t := public.moderation_mask_by_rules(public.mask_contact_text(public.mask_relay_contacts(t)));
  if cardinality(refs) > 0 then
    for i in 1 .. cardinality(refs) loop
      t := replace(t, chr(57600 + i), refs[i]);
    end loop;
  end if;
  return jsonb_build_object('body', t, 'filtered', t is distinct from coalesce(p_body, ''));
end;
$$;

-- The same trigger as migration 216, now also masking contacts on any path into a buyer-vendor chat.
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
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_vendor') then
    return new;
  end if;
  v_masked := public.mask_relay_contacts(new.body);
  if not public.conversation_address_unlocked(new.conversation_id) then
    v_masked := public.mask_street_address(v_masked);
  end if;
  if v_masked is distinct from new.body then
    new.body := v_masked;
    new.filtered := true;
  end if;
  return new;
end;
$$;
revoke all on function public.messages_mask_address() from public, anon, authenticated;
