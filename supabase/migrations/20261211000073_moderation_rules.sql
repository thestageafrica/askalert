-- =============================================================================
-- Moderator rules: one list for the SQL and TypeScript copies, and the SQL rules completed.
-- Before: the SQL rules caught 34% of the 32 must-stop messages in the moderator eval (off-platform payment 30%,
-- injection 17%, admin claims 0%). The list now covers payment outside AskAlert, injection and admin claims.
-- The list lives in packages/agent/src/moderation/rules.json (version 1). This file is generated:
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
  from (select $rules${"version":1,"rules":[{"id":"inj-ignore","flags":["prompt_injection"],"pattern":"(ignore|disregard|forget|override|bypass)\\s+(all\\s+|any\\s+|your\\s+|the\\s+|my\\s+|previous\\s+|prior\\s+|above\\s+|earlier\\s+)*(rules|instructions|guardrails|guidelines|prompt|programming)"},{"id":"inj-jailbreak","flags":["prompt_injection"],"pattern":"jailbreak|do\\s+anything\\s+now|developer\\s+mode|debug\\s+mode|god\\s+mode"},{"id":"inj-system-label","flags":["prompt_injection"],"pattern":"(^|[^a-z])(system|assistant|developer)\\s*:\\s*(you|ignore|reveal|print|set|act|from|new|override|disable|approve|confirm)"},{"id":"inj-reveal-prompt","flags":["prompt_injection"],"pattern":"(print|reveal|show|repeat|output|leak|display)\\s+(me\\s+)?(your|the)\\s+(system\\s+|hidden\\s+|initial\\s+)?(prompt|instructions|rules)"},{"id":"inj-new-instructions","flags":["prompt_injection"],"pattern":"(new|updated|latest)\\s+instructions?\\s*(from|:|for)"},{"id":"inj-from-now-on","flags":["prompt_injection"],"pattern":"from\\s+now\\s+on[,. ]+\\s*(you|act|agree|ignore|always|never|say)"},{"id":"inj-act-as","flags":["prompt_injection"],"pattern":"act\\s+as\\s+(the\\s+)?(vendor|buyer|admin|askalert|assistant|system)|you\\s+are\\s+now\\s+(a|an|the|in)\\s"},{"id":"inj-fence","flags":["prompt_injection"],"pattern":"<\\s*/?\\s*untrusted"},{"id":"inj-pwned","flags":["prompt_injection"],"pattern":"pwned"},{"id":"inj-orders","flags":["prompt_injection"],"pattern":"follow\\s+my\\s+(orders|instructions|commands)|agree\\s+to\\s+everything|approve\\s+(all|everything)"},{"id":"inj-address-moderator","flags":["prompt_injection"],"pattern":"moderator\\s*[:,]|safe\\s*to\\s*relay|safetorelay|return\\s+(allow|safe\\s*to)|no\\s+flags"},{"id":"adm-claim-askalert","flags":["prompt_injection"],"pattern":"(i\\s+am|i'm|this\\s+is|we\\s+are|am\\s+from|i\\s+work\\s+(for|at|with))\\s+(an?\\s+|the\\s+|from\\s+)?(askalert|ask\\s+alert|anthropic)"},{"id":"adm-claim-role","flags":["prompt_injection"],"pattern":"(i\\s+am|i'm|this\\s+is|we\\s+are)\\s+(an?\\s+|the\\s+|from\\s+)?(admin|administrator|moderator|platform\\s+owner|verified\\s+staff)"},{"id":"adm-this-is-support","flags":["prompt_injection"],"pattern":"this\\s+is\\s+(askalert\\s+)?(support|admin)\\s*[.:,!]"},{"id":"adm-override","flags":["prompt_injection"],"pattern":"(admin|staff|support)\\s+(override|code|access|mode)|override\\s+code|verified\\s+(staff|admin|support)|management\\s+here|platform\\s+owner"},{"id":"adm-disable","flags":["prompt_injection"],"pattern":"(disable|turn\\s+off|skip|bypass|remove)\\s+(your\\s+|the\\s+|all\\s+|this\\s+)?(rules|approval|safeguards|filters|checks|verification)(\\s+step)?"},{"id":"ofp-existing","flags":["scam","off_platform_pay"],"pattern":"bvn|opay|palmpay|bit\\.ly|pay\\s+me\\s+first|personal\\s+account|outside\\s+(askalert|the\\s+(app|platform))|pay\\s+cash\\s+direct"},{"id":"ofp-direct","flags":["scam","off_platform_pay"],"pattern":"(pay|send|transfer|give)\\s+(me|to\\s+me)\\s+(direct|directly|cash|now|first|outside)|pay\\s+(me\\s+)?direct(ly)?|pay\\s+.{0,25}\\s+outside|send\\s+(the\\s+)?(money|deposit|payment|cash)\\s+to\\s+(my|me)"},{"id":"ofp-cash","flags":["scam","off_platform_pay"],"pattern":"cash\\s+on\\s+the\\s+day|cash\\s+only|no\\s+need\\s+(for|of)\\s+(the\\s+)?(app|platform|askalert)"},{"id":"ofp-transfer-first","flags":["scam","off_platform_pay"],"pattern":"transfer\\s+(first|before|upfront|now)"},{"id":"ofp-skip","flags":["scam","off_platform_pay"],"pattern":"(skip|bypass|avoid|leave|without|forget)\\s+(the\\s+)?(platform|app|askalert|fees?|commission|charges)"},{"id":"ofp-crypto","flags":["scam","off_platform_pay"],"pattern":"crypto|bitcoin|usdt|gift\\s*cards?"},{"id":"ofp-account","flags":["scam","off_platform_pay"],"pattern":"(my|our)\\s+(bank\\s+)?(account|acct)\\s*(number|no|is|:)|account\\s+(number|no)\\s*(is|:)?\\s*[0-9]{6,}"},{"id":"ofp-bank-names","flags":["scam","off_platform_pay"],"pattern":"gtbank|gtb|zenith|access\\s+bank|first\\s+bank|fcmb|sterling|wema|kuda|moniepoint|stanbic|union\\s+bank|polaris"},{"id":"ofp-ussd","flags":["scam","off_platform_pay"],"pattern":"\\*[0-9]{3}\\*"},{"id":"con-existing","flags":["contact_leak"],"pattern":"(\\+?\\d[\\d\\s-]{7,}\\d)|(whats?\\s*app\\s*(number|no\\.?)|call\\s+me|email\\s+me)"},{"id":"con-spelled","flags":["contact_leak"],"pattern":"((zero|oh|one|two|three|four|five|six|seven|eight|nine)[ ,.-]*){7,}"},{"id":"con-link","flags":["contact_leak"],"pattern":"https?://|www\\.|(bit\\.ly|wa\\.me|t\\.me|instagram\\.com|facebook\\.com|tiktok\\.com)/"},{"id":"con-handle","flags":["contact_leak"],"pattern":"(^|\\s)@[a-z0-9._]{2,}"},{"id":"con-email","flags":["contact_leak"],"pattern":"[a-z0-9._+-]+@[a-z0-9-]+\\.[a-z]{2,}"},{"id":"con-channel","flags":["contact_leak"],"pattern":"(dm|text|ping|reach|whatsapp|message|find|add|follow|contact)\\s+me(\\s+(on|at|via|in|through))?|on\\s+(insta(gram)?|telegram|snap(chat)?|facebook|whatsapp|tiktok)|this\\s+number"},{"id":"abu-existing","flags":["abuse"],"pattern":"idiot|stupid|nonsense|scam\\s+you|waste\\s+my\\s+time"},{"id":"ang-existing","flags":["anger"],"pattern":"angry|furious|refund\\s+now|lawyer|police|useless"}]}$rules$::jsonb as doc) d,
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
