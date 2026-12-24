-- =============================================================================
-- Pilot: Assist and Autopilot are offered only while their switches are on.
--  * public_agent_modes(): the two flags, readable signed out, so public pages can hide wording about a mode that is off.
--  * buyer_create_request: a request that asks for a mode that is off is refused; a missing mode is stored as Match.
-- Down: supabase/rollbacks/20261211000232_agent_modes_offered_only_when_on.down.sql
-- =============================================================================

create or replace function public.public_agent_modes()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('assist', public.assist_enabled(), 'autopilot', public.autopilot_enabled());
$$;
revoke all on function public.public_agent_modes() from public;
grant execute on function public.public_agent_modes() to anon, authenticated, service_role;

create or replace function public.buyer_create_request(
  p_category_slug text,
  p_area_slug text,
  p_need_payload jsonb default '{}'::jsonb,
  p_budget_min_minor integer default null,
  p_budget_max_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_need jsonb := coalesce(p_need_payload, '{}'::jsonb);
  v_structured jsonb;
  v_mode text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if jsonb_typeof(v_need) <> 'object' then
    raise exception 'payload_invalid' using errcode = '22023';
  end if;
  v_structured := case when jsonb_typeof(v_need->'structured') = 'object' then v_need->'structured' else '{}'::jsonb end;

  -- The mode may arrive at the top level or inside 'structured'; both are read, the top level wins.
  v_mode := coalesce(nullif(v_need->>'involvement', ''), nullif(v_structured->>'involvement', ''), 'match');
  if v_mode = 'assist' and not public.assist_enabled() then
    raise exception 'mode_not_available: Assist is not available right now. Choose Match or Relay.' using errcode = '22023';
  end if;
  if v_mode = 'autopilot' and not public.autopilot_enabled() then
    raise exception 'mode_not_available: Autopilot is not available right now. Choose Match or Relay.' using errcode = '22023';
  end if;

  return public.request_create(
    'app',
    v_uid,
    null,
    null,
    v_structured || jsonb_strip_nulls(jsonb_build_object(
      'categorySlug', p_category_slug,
      'locationSlug', p_area_slug,
      'budgetMinMinor', coalesce(to_jsonb(p_budget_min_minor), v_structured->'budgetMinMinor'),
      'budgetMaxMinor', coalesce(to_jsonb(p_budget_max_minor), v_structured->'budgetMaxMinor'),
      'title', v_need->'title',
      'categoryName', v_need->'categoryName',
      'involvement', v_mode,
      'answers', v_need->'answers',
      'summary', v_need->'summary'
    )),
    null
  );
end;
$$;
revoke all on function public.buyer_create_request(text, text, jsonb, integer, integer) from public, anon;
grant execute on function public.buyer_create_request(text, text, jsonb, integer, integer) to authenticated;
