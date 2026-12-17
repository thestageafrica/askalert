-- Contact details in forms the phone and email masks do not read are now hidden in chat messages:
-- full-width and emoji digits, number words (Yoruba, Igbo), "continue on telegram", "add me there".
-- Before: the moderator flagged these but delivered them untouched (6 of the 20 extra eval cases).
-- The list is "maskRules" in packages/agent/src/moderation/rules.json (maskVersion 1); the TypeScript twin is maskByRules.
-- The list embedded below must equal maskRules in rules.json (a test checks it).
-- Down: supabase/rollbacks/20261211000078_contact_mask_rules.down.sql

create table if not exists public.moderation_mask_rules (
  id text primary key,
  pattern text not null,
  active boolean not null default true,
  version integer not null,
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.moderation_mask_rules enable row level security;
revoke all on public.moderation_mask_rules from public, anon, authenticated;
grant select on public.moderation_mask_rules to service_role;

insert into public.moderation_mask_rules (id, pattern, active, version)
select e->>'id', e->>'pattern', true, (d.doc->>'version')::int
  from (select $rules${"version":1,"rules":[{"id":"mask-fullwidth-digits","pattern":"[０-９]{7,}"},{"id":"mask-keycap-digits","pattern":"([0-9]️?⃣[ ]*){7,}"},{"id":"mask-yoruba-igbo-words","pattern":"((odo|okan|meji|meta|merin|marun|mefa|meje|mejo|mesan|otu|abuo|ato|ano|ise|isii|asaa|asato|itoolu)[ ,.-]+){6,}"},{"id":"mask-channel-move","pattern":"(on|via|through|to|in)\\s+(telegram|facebook|whatsapp|insta(gram)?|snap(chat)?|tiktok)"},{"id":"mask-channel-better","pattern":"(telegram|facebook|whatsapp|insta(gram)?|snap(chat)?|tiktok)\\s+(is|are)\\s+(faster|better|easier)"},{"id":"mask-add-me-there","pattern":"(add|follow|find|reach)\\s+(me|you)\\s+(there|here)"}]}$rules$::jsonb as doc) d, jsonb_array_elements(d.doc->'rules') e
on conflict (id) do update set pattern = excluded.pattern, version = excluded.version, active = true, updated_at = timezone('utc', now());

create or replace function public.moderation_mask_by_rules(p_text text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out text := coalesce(p_text, '');
  r record;
begin
  for r in select pattern from public.moderation_mask_rules where active order by id loop
    v_out := regexp_replace(v_out, r.pattern, '[contact hidden]', 'gi');
  end loop;
  return v_out;
end;
$$;
revoke all on function public.moderation_mask_by_rules(text) from public, anon;
grant execute on function public.moderation_mask_by_rules(text) to authenticated, service_role;

-- The chat mask: the existing phone, email and link mask first, then the rule mask.
create or replace function public.conversation_hub_mask_body(p_body text)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'body', public.moderation_mask_by_rules(public.mask_contact_text(p_body)),
    'filtered', public.moderation_mask_by_rules(public.mask_contact_text(p_body)) is distinct from coalesce(p_body, '')
  );
$$;
