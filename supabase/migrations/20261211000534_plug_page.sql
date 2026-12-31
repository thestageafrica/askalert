-- The new Plug Track page: the one answer it already asks for also gives the amounts, the date a reward ended, the date a friend joined, whether
-- a friend is still being checked, the two waiting times, and the words people share. The share words can be changed in Admin.
-- Nothing about how credit is earned, locked, spent or ended changes: only my_plug_track's answer grows.
-- Down: supabase/rollbacks/20261211000534_plug_page.down.sql

create function public.plug_share_text() returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value ->> 'text' from public.app_settings where key = 'plug.share_text'),
    'Join me on AskAlert to find trusted vendors in Lekki and get quotes fast. Use my code {code} or this link: {link}');
$$;

create function public.admin_plug_share_text() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object('text', public.plug_share_text());
end;
$$;

create function public.admin_save_plug_share_text(p_text text, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_text text := btrim(coalesce(p_text, '')); v_reason text := left(btrim(coalesce(p_reason, '')), 300);
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  -- The person's own code and link go in by themselves. No other address, and no promise of money.
  if length(v_text) not between 20 and 400 or position('{code}' in v_text) = 0 or position('{link}' in v_text) = 0 or v_text ~* '(https?:|www\.|wa\.me|\mcash\M|\mguarantee|\mwithdraw|\mescrow\M|\mfree money\M|\mwin(ner)?\M)' then
    raise exception 'share_text_invalid' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value) values ('plug.share_text', jsonb_build_object('text', v_text)) on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plug_share_text_changed', 'app_settings', null, jsonb_build_object('reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.plug_share_text(), public.admin_plug_share_text(), public.admin_save_plug_share_text(text, text) from public, anon, authenticated;
grant execute on function public.admin_plug_share_text(), public.admin_save_plug_share_text(text, text) to authenticated;

select public.migration_patch('534', 'public.my_plug_track(text)', array[
  $o$w.status, w.vests_at, w.expires_at,$o$, $n$w.used_minor, w.status, w.vests_at, w.expires_at,$n$,
  $o$r.kind, r.amount, r.vests_at, r.expires_at,$o$, $n$r.kind, r.amount, r.used_minor, r.vests_at, r.expires_at,$n$,
  $o$'status', status, 'date', case status when 'waiting' then vests_at when 'earned' then expires_at end, 'new', fresh)$o$,
  $n$'status', status, 'date', case status when 'waiting' then vests_at when 'earned' then expires_at when 'expired' then expires_at end, 'new', fresh,
                                   'kind', kind, 'amount_minor', amount, 'left_minor', case status when 'earned' then amount - coalesce(used_minor, 0) else 0 end)$n$,
  $o$jsonb_build_object('n', f.n, 'status', f.status, 'name', f.name)$o$, $n$jsonb_build_object('n', f.n, 'status', f.status, 'name', f.name, 'joined_at', f.joined_at, 'checking', f.checking)$n$,
  $o$select row_number() over (order by g.joined_at, g.id) as n,$o$, $n$select row_number() over (order by g.joined_at, g.id) as n, g.joined_at, g.review_flag and g.status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED') as checking,$n$,
  $o$'paused', not public.feature_on('plug_referral_code_field'),$o$, $n$'share_text', public.plug_share_text(), 'reward_days', public.usage_setting('plug_reward_days', 90), 'wait_days', public.usage_setting('plug_vest_days', 7),
    'paused', not public.feature_on('plug_referral_code_field'),$n$]);
