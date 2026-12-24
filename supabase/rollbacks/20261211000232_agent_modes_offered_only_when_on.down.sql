-- Down for 20261211000232: restores buyer_create_request from 20260372000001 and drops the public flag reader.
drop function if exists public.public_agent_modes();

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
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if jsonb_typeof(v_need) <> 'object' then
    raise exception 'payload_invalid' using errcode = '22023';
  end if;
  v_structured := case when jsonb_typeof(v_need->'structured') = 'object' then v_need->'structured' else '{}'::jsonb end;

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
      'involvement', v_need->'involvement',
      'answers', v_need->'answers',
      'summary', v_need->'summary'
    )),
    null
  );
end;
$$;
revoke all on function public.buyer_create_request(text, text, jsonb, integer, integer) from public, anon;
grant execute on function public.buyer_create_request(text, text, jsonb, integer, integer) to authenticated;
