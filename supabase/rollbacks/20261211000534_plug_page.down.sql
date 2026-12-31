-- Undo 534. A changed share text is deleted. Put the older web app back first.
select public.migration_patch('534', 'public.my_plug_track(text)', array[
  $o$w.used_minor, w.status, w.vests_at, w.expires_at,$o$, $n$w.status, w.vests_at, w.expires_at,$n$,
  $o$r.kind, r.amount, r.used_minor, r.vests_at, r.expires_at,$o$, $n$r.kind, r.amount, r.vests_at, r.expires_at,$n$,
  $o$'status', status, 'date', case status when 'waiting' then vests_at when 'earned' then expires_at when 'expired' then expires_at end, 'new', fresh,
                                   'kind', kind, 'amount_minor', amount, 'left_minor', case status when 'earned' then amount - coalesce(used_minor, 0) else 0 end)$o$, $n$'status', status, 'date', case status when 'waiting' then vests_at when 'earned' then expires_at end, 'new', fresh)$n$,
  $o$jsonb_build_object('n', f.n, 'status', f.status, 'name', f.name, 'joined_at', f.joined_at, 'checking', f.checking)$o$, $n$jsonb_build_object('n', f.n, 'status', f.status, 'name', f.name)$n$,
  $o$select row_number() over (order by g.joined_at, g.id) as n, g.joined_at, g.review_flag and g.status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED') as checking,$o$, $n$select row_number() over (order by g.joined_at, g.id) as n,$n$,
  $o$'share_text', public.plug_share_text(), 'reward_days', public.usage_setting('plug_reward_days', 90), 'wait_days', public.usage_setting('plug_vest_days', 7),
    'paused', not public.feature_on('plug_referral_code_field'),$o$, $n$'paused', not public.feature_on('plug_referral_code_field'),$n$]);
drop function public.admin_save_plug_share_text(text, text), public.admin_plug_share_text(), public.plug_share_text();
delete from public.app_settings where key = 'plug.share_text';
