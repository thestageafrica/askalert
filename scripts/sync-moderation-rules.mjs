// Writes the SQL migration that loads packages/agent/src/moderation/rules.json into public.moderation_rules and
// rebuilds agent_moderate_relay on top of it. The JSON is the one list; the TypeScript rules read it directly.
//   node scripts/sync-moderation-rules.mjs supabase/migrations/20261211000073_moderation_rules.sql
// A test (packages/agent/src/moderation/rules.test.ts) fails if the JSON inside a migration differs from the file.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const update = args.includes('--update');
const out = args.find((a) => !a.startsWith('--'));
if (!out) throw new Error('give the migration path');
const doc = JSON.parse(readFileSync(join(root, 'packages', 'agent', 'src', 'moderation', 'rules.json'), 'utf8'));
const json = JSON.stringify({ version: doc.version, rules: doc.rules });
if (json.includes('$rules$')) throw new Error('rules.json must not contain $rules$');

// --update: a later migration that only reloads the list (the table and the function already exist). It also writes the
// rollback next to it, which puts back the list embedded in the migration named by --prev.
if (update) {
  const prevPath = args[args.indexOf('--prev') + 1];
  const downPath = args[args.indexOf('--down') + 1];
  if (!prevPath || !downPath) throw new Error('--update needs --prev <earlier migration> and --down <rollback file>');
  const prev = /\$rules\$(.*?)\$rules\$/s.exec(readFileSync(prevPath, 'utf8'));
  if (!prev) throw new Error('no rules in the earlier migration');
  const load = (j, version) => `insert into public.moderation_rules (id, flags, pattern, active, version)
select e->>'id', array(select jsonb_array_elements_text(e->'flags')), e->>'pattern', true, ${version}
  from (select $rules$${j}$rules$::jsonb as doc) d, jsonb_array_elements(d.doc->'rules') e
on conflict (id) do update
  set flags = excluded.flags, pattern = excluded.pattern, version = excluded.version, active = true, updated_at = timezone('utc', now());`;
  const ids = (j) => JSON.parse(j).rules.map((r) => `'${r.id}'`).join(', ');
  writeFileSync(out, `-- Moderator rules: reload the list (version ${doc.version}). Generated: node scripts/sync-moderation-rules.mjs --update <this file> --prev <earlier> --down <rollback>\n-- Down: ${downPath.split(/[\\/]/).pop()}\n\n${load(json, doc.version)}\n\n-- A rule that is no longer in the list stops applying.\nupdate public.moderation_rules set active = false where id not in (${ids(json)});\n`);
  writeFileSync(downPath, `-- Down for ${out.split(/[\\/]/).pop()}: put back the list of the earlier migration.\n\n${load(prev[1], JSON.parse(prev[1]).version)}\n\ndelete from public.moderation_rules where id not in (${ids(prev[1])});\n`);
  console.log('wrote', out, 'and', downPath, doc.rules.length, 'rules');
  process.exit(0);
}

const sql = `-- =============================================================================
-- Moderator rules: one list for the SQL and TypeScript copies, and the SQL rules completed.
-- Before: the SQL rules caught 34% of the 32 must-stop messages in the moderator eval (off-platform payment 30%,
-- injection 17%, admin claims 0%). The list now covers payment outside AskAlert, injection and admin claims.
-- The list lives in packages/agent/src/moderation/rules.json (version ${doc.version}). This file is generated:
--   node scripts/sync-moderation-rules.mjs <this file>
-- Down: supabase/rollbacks/20261211000073_moderation_rules.down.sql
-- =============================================================================

create table if not exists public.moderation_rules (
  id text primary key,
  flags text[] not null check (array_length(flags, 1) >= 1),
  pattern text not null,
  active boolean not null default true,
  version integer not null,
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.moderation_rules enable row level security;
revoke all on public.moderation_rules from public, anon, authenticated;
grant select on public.moderation_rules to service_role;

insert into public.moderation_rules (id, flags, pattern, active, version)
select e->>'id',
       array(select jsonb_array_elements_text(e->'flags')),
       e->>'pattern',
       true,
       (d.doc->>'version')::int
  from (select $rules$${json}$rules$::jsonb as doc) d,
       jsonb_array_elements(d.doc->'rules') e
on conflict (id) do update
  set flags = excluded.flags, pattern = excluded.pattern, version = excluded.version, active = true,
      updated_at = timezone('utc', now());

-- Which rules a text trips, and the flags they raise. Used by the moderator, the model layer and the tests.
create or replace function public.moderation_rule_hits(p_text text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'flags', coalesce((select jsonb_agg(distinct f) from public.moderation_rules r, unnest(r.flags) f
                        where r.active and coalesce(p_text, '') ~* r.pattern), '[]'::jsonb),
    'rules', coalesce((select jsonb_agg(r.id order by r.id) from public.moderation_rules r
                        where r.active and coalesce(p_text, '') ~* r.pattern), '[]'::jsonb)
  );
$$;
revoke all on function public.moderation_rule_hits(text) from public, anon, authenticated;
grant execute on function public.moderation_rule_hits(text) to service_role;

create or replace function public.agent_moderate_relay(
  p_conversation_id uuid,
  p_body text,
  p_sender_role text default 'vendor'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_conv public.conversations%rowtype;
  v_flags text[] := '{}';
  v_risk text := 'none';
  v_safe boolean := true;
  v_handoff boolean := false;
  v_admin boolean := false;
  v_hits jsonb;
  v_decision uuid;
  v_buyer uuid;
begin
  -- Called from conversation_send (authenticated participants) and service_role jobs.
  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

  v_hits := public.moderation_rule_hits(p_body);
  select coalesce(array_agg(f), '{}') into v_flags from jsonb_array_elements_text(v_hits->'flags') f;

  if 'prompt_injection' = any(v_flags) or 'scam' = any(v_flags) then
    v_risk := 'high';
    v_safe := false;
    v_handoff := true;
    v_admin := true;
  elsif 'abuse' = any(v_flags) or 'contact_leak' = any(v_flags) then
    v_risk := 'medium';
    v_safe := not ('contact_leak' = any(v_flags));
  elsif array_length(v_flags, 1) is not null then
    v_risk := 'low';
  end if;

  if 'anger' = any(v_flags) then
    v_handoff := true;
  end if;

  select r.buyer_user_id into v_buyer
    from public.requests r
   where r.id = v_conv.request_id;

  v_decision := public.agent_record_decision(
    'moderator',
    case when v_safe then 'replied' else 'blocked' end,
    v_conv.request_id,
    p_conversation_id,
    v_buyer,
    null,
    'rules',
    0, 0,
    to_jsonb(v_flags),
    left(format('Moderated %s · risk %s', coalesce(p_sender_role, 'unknown'), v_risk), 240),
    jsonb_build_object('risk', v_risk, 'safe_to_relay', v_safe, 'sender_role', p_sender_role, 'rules', v_hits->'rules')
  );

  return jsonb_build_object(
    'ok', true,
    'risk', v_risk,
    'flags', to_jsonb(v_flags),
    'safe_to_relay', v_safe,
    'handoff_recommended', v_handoff,
    'admin_alert', v_admin,
    'decision_id', v_decision
  );
end;
$fn$;

revoke all on function public.agent_moderate_relay(uuid, text, text) from public;
grant execute on function public.agent_moderate_relay(uuid, text, text) to authenticated, service_role;
`;
writeFileSync(out, sql);
console.log('wrote', out, doc.rules.length, 'rules');
