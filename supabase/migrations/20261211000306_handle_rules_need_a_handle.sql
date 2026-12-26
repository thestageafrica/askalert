-- Chat masking: everyday talk about an app is no longer hidden.
--   "my insta page is new"  - after "page", only something shaped like a handle counts
--   "on insta yesterday"    - a channel named with a past time is not an invitation to move there
-- The mask list is "maskRules" in packages/agent/src/moderation/rules.json (maskVersion 2); a test checks this copy.
-- Down: supabase/rollbacks/20261211000306_handle_rules_need_a_handle.down.sql

insert into public.moderation_mask_rules (id, pattern, active, version)
select e->>'id', e->>'pattern', true, (d.doc->>'version')::int
  from (select $rules${"version":2,"rules":[{"id":"mask-fullwidth-digits","pattern":"[０-９]{7,}"},{"id":"mask-keycap-digits","pattern":"([0-9]️?⃣[ ]*){7,}"},{"id":"mask-yoruba-igbo-words","pattern":"((odo|okan|meji|meta|merin|marun|mefa|meje|mejo|mesan|otu|abuo|ato|ano|ise|isii|asaa|asato|itoolu)[ ,.-]+){6,}"},{"id":"mask-channel-move","pattern":"(on|via|through|to|in)\\s+(telegram|facebook|whatsapp|insta(gram)?|snap(chat)?|tiktok)(?![a-z])(?!\\s+(yesterday|earlier|last\\s+(night|week|month)|the\\s+other\\s+day))"},{"id":"mask-channel-better","pattern":"(telegram|facebook|whatsapp|insta(gram)?|snap(chat)?|tiktok)\\s+(is|are)\\s+(faster|better|easier)"},{"id":"mask-add-me-there","pattern":"(add|follow|find|reach)\\s+(me|you)\\s+(there|here)"}]}$rules$::jsonb as doc) d, jsonb_array_elements(d.doc->'rules') e
on conflict (id) do update set pattern = excluded.pattern, version = excluded.version, active = true, updated_at = timezone('utc', now());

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
  plain constant text := '(?:down|up|not|the|a|an|my|your|on|off|fine|ok|okay|working|same|available|open|there|here|this|that|faster|better|easier|slow|free|bad|good|broken|busy|for|to|and|or|is|now|new|old|gone|private|public|hacked|back|nice|dead|blocked|updated|active|tonight|morning|week|weekend|full|empty|looking|verified)';
  -- Words that follow "insta", "ig" or "snap" in ordinary talk.
  stop constant text := '(?:down|up|not|the|a|an|my|your|on|off|fine|ok|okay|working|same|available|open|there|here|this|that|faster|better|easier|slow|free|bad|good|broken|busy|for|to|and|or|is|na|now|pot|later|tomorrow|today|yesterday|page|story|stories|post|posts|reel|reels|photo|photos|picture|pictures|pics|shot|shots|video|videos|live|account|handle|username|number|message|chat|group|link|app|too|also|please|abeg|just|yet|new|old|gone|private|public|hacked|back|nice|dead|blocked|updated|active|tonight|morning|week|weekend|full|empty|looking|verified)';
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
  t := regexp_replace(t, '\y' || app || '\s+(?:handle|username|user\s+name|id)(?:\s+is)?\s+@?(?!' || plain || '\y)[a-z0-9._]{3,}', '[contact hidden]', 'gi');
  -- "page" is also an ordinary word ("my insta page is new"), so after it only something shaped like a handle counts.
  t := regexp_replace(t, '\y' || app || '\s+page(?:\s+is)?\s+(?:@[a-z0-9._]{3,}|(?=[a-z0-9._]*(?:_|[a-z]\.[a-z]|[a-z][0-9]))[a-z][a-z0-9._]{2,})', '[contact hidden]', 'gi');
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
