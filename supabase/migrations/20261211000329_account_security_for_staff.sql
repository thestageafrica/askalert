-- What staff may see about an account's sign-in, and the freeze a super admin can set or lift. No codes, numbers or
-- emails leave these functions.

create or replace function public.admin_account_security(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last timestamptz;
  v_freeze public.account_freezes%rowtype;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select last_sign_in_at into v_last from auth.users where id = p_user_id;
  if not found then
    return null;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'account_security_viewed', 'profiles', p_user_id, '{}'::jsonb);
  select * into v_freeze from public.account_freezes where user_id = p_user_id;
  return jsonb_build_object(
    'two_factor', exists (select 1 from auth.mfa_factors f join public.mfa_approved_factors a on a.factor_id = f.id
                           where f.user_id = p_user_id and f.status::text = 'verified'),
    'last_sign_in_at', v_last,
    'trusted_devices', (select count(*) from public.account_devices where user_id = p_user_id and trusted_until > timezone('utc', now())),
    'frozen', v_freeze.user_id is not null,
    'frozen_at', v_freeze.frozen_at,
    'frozen_by', v_freeze.source);
end;
$$;

create or replace function public.admin_set_account_freeze(p_user_id uuid, p_frozen boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'reason_needed' using errcode = 'P0001';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'not_yourself' using errcode = 'P0001';
  end if;
  if p_frozen then
    insert into public.account_freezes (user_id, source, reason, actor) values (p_user_id, 'staff', trim(p_reason), auth.uid())
    on conflict (user_id) do nothing;
    perform public.account_revoke_access(p_user_id);
  else
    delete from public.account_freezes where user_id = p_user_id;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when p_frozen then 'account_frozen' else 'account_unfrozen' end, 'account_freezes', p_user_id,
    jsonb_build_object('reason', trim(p_reason)));
end;
$$;

revoke all on function public.admin_account_security(uuid), public.admin_set_account_freeze(uuid, boolean, text) from public, anon;
grant execute on function public.admin_account_security(uuid), public.admin_set_account_freeze(uuid, boolean, text) to authenticated;

-- A draft only: nothing sends it. For a security notice outside the 24-hour window.
insert into public.whatsapp_templates (name, language_code, category, body, variable_names, buttons, example_values, audience, notification_event, plan_requirement, status)
values ('askalert_security_notice', 'en', 'UTILITY',
  'Hi {{name}}, {{change}} on your AskAlert account. If this was not you, reset your password now: {{reset_url}}. Reply STOP to stop messages.',
  array['name', 'change', 'reset_url'], '[]'::jsonb,
  '{"name":"Ada","change":"two-factor authentication was turned off","reset_url":"https://www.askalert.com/auth/forgot-password/"}'::jsonb,
  'buyer', 'account_security', null, 'draft')
on conflict (name, language_code) do nothing;

notify pgrst, 'reload schema';
