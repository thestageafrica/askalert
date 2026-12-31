-- Every limit added in 537 to 543 joins price_settings, the table behind Admin, Usage costs and limits: bounds, reason, history, audit, undo.
-- New here: one line of help and the default of each setting, "Reset to default", and the email company's own limit as a ceiling.
-- Each starts at the value in use, so nothing changes today. The code reads the value at the moment it checks.
-- No amount, fee, payout, refund or payment state is touched.
-- Down: supabase/rollbacks/20261211000544_editable_limits.down.sql

alter table public.price_settings drop constraint price_settings_unit_check;
alter table public.price_settings add constraint price_settings_unit_check check (unit in ('naira', 'count', 'percent', 'mb', 'kb', 'seconds', 'minutes', 'hours', 'days', 'months', 'choice'));
alter table public.price_settings add column help text, add column default_minor integer;

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads, default_minor, help)
select v.key, least(greatest(coalesce(v.now, v.def), v.lo), v.hi), v.lo, v.hi, v.grp, v.unit, v.label, v.app, v.def, v.help from (values
  ('mail_daily_cap', (select (value ->> 'daily_cap')::integer from public.app_settings where key = 'admin_mail'), 40, 0, 50000, 'mail', 'count', 'Emails a day from Admin mail', false, 'The rest wait for the next day. 0 stops all mail from this page, tests too. It cannot be above the email provider limit below.'),
  ('mail_provider_daily_limit', null, 100, 1, 100000, 'mail', 'count', 'Emails a day your email provider allows', false, 'Your email provider allows 100 a day and 3,000 a month (Resend free plan). Sign-in codes and receipts use it too. Change it when the plan changes.'),
  ('mail_staff_hour', (select (value ->> 'staff_hour')::integer from public.app_settings where key = 'admin_mail'), 30, 1, 500, 'mail', 'count', 'Emails one staff member can start in an hour', false, 'A super admin is held back by the daily limit instead.'),
  ('mail_many_people', null, 20, 1, 500, 'mail', 'count', 'People one email can go to without a super admin', false, 'Above this, only a super admin can send it.'),
  ('mail_keep_months', null, 12, 3, 24, 'mail', 'months', 'Sent emails are kept for', false, 'After this the text and the list of people go. The exact copy in the audit log stays.'),
  ('announcement_popup_days', (select (value ->> 'popup_days')::integer from public.app_settings where key = 'announcements'), 3, 1, 90, 'announcements', 'days', 'Time between two popups for one person', false, 'A person never sees two popups inside this time.'),
  ('announcement_approval_over', (select (value ->> 'approval_over')::integer from public.app_settings where key = 'announcements'), 0, 0, 1000000, 'announcements', 'count', 'People reached before a second admin must approve', false, 'An announcement that reaches more people waits for another admin. 0 turns the second approval off.'),
  ('announcement_batch', (select (value ->> 'batch')::integer from public.app_settings where key = 'announcements'), 200, 10, 1000, 'announcements', 'count', 'People reached in each batch', false, 'One batch goes every 2 minutes. A larger one is faster and heavier for the database.'),
  ('announcement_whatsapp_days', null, 1, 1, 30, 'announcements', 'days', 'Time between two WhatsApp announcements for one person', false, 'Never more than one a day. Meta rules stay whatever you set: only within 24 hours of the person’s own message, never after STOP, and offers only to people who said yes.'),
  ('announcement_banner_days', null, 7, 1, 90, 'announcements', 'days', 'A banner or popup with no end date stops after', false, 'Counted from the day it starts.'),
  ('support_restrict_days', null, 30, 1, 365, 'accounts', 'days', 'Longest pause of a feature Support can set', false, 'A super admin can set longer.'),
  ('support_suspend_days', null, 7, 1, 90, 'accounts', 'days', 'Longest suspension Support can set', false, 'A super admin can set longer, or no end date. Only a super admin can ban.'),
  ('appeal_text_max', null, 1000, 200, 4000, 'accounts', 'count', 'Characters in an appeal', false, 'The longest text a person can send.'),
  ('appeal_photos_max', null, 3, 0, 5, 'accounts', 'count', 'Photos with an appeal', false, '0 means an appeal has no photos.'),
  ('trust_raw_days', (select (value ->> 'raw_days')::integer from public.app_settings where key = 'trust.retention'), 30, 1, 90, 'trust', 'days', 'A network address is kept for', false, 'After this only a salted hash and the network stay. The clean-up runs every night.'),
  ('trust_keep_months', (select (value ->> 'keep_months')::integer from public.app_settings where key = 'trust.retention'), 12, 1, 24, 'trust', 'months', 'Trust signals are kept for', false, 'After this everything about a signal goes.'),
  ('trust_quiet_days', null, 30, 1, 365, 'trust', 'days', 'A flag that staff closed stays closed for', false, 'The same people are not flagged again by the same rule inside this time.'),
  ('trust_block_minutes', null, 60, 5, 1440, 'trust', 'minutes', 'A rule blocks sign-in from an address for', false, 'Only the rule for failed sign-ins can do this, and only when “Act on trust flags” is on.'),
  ('trust_step_up_days', null, 7, 1, 30, 'trust', 'days', 'A rule asks for the code at sign-in for', false, 'Only when “Act on trust flags” is on.'),
  ('trust_restrict_days', null, 1, 1, 30, 'trust', 'days', 'A rule pauses a feature for', false, 'Only when “Act on trust flags” is on.'),
  ('trust_suspend_days', null, 7, 1, 30, 'trust', 'days', 'A rule suspends an account for', false, 'Only when “Suspend by itself” is on too.'),
  ('blog_revisions', null, 10, 1, 50, 'blog', 'count', 'Older copies kept of each post', false, 'The oldest copy goes when a new one is saved.'),
  ('blog_revision_minutes', null, 10, 1, 120, 'blog', 'minutes', 'Time between two copies made while typing', false, 'Pressing Save always makes a copy.'),
  ('blog_autosave_seconds', null, 4, 2, 60, 'blog', 'seconds', 'The editor saves by itself after a pause of', false, 'Counted from the last key pressed. Drafts and posts in review only.'),
  ('blog_preview_days', null, 7, 1, 30, 'blog', 'days', 'A preview link works for', false, 'Links already made keep their own end date.'),
  ('blog_drafts_per_hour', null, 30, 1, 200, 'blog', 'count', 'Drafts one writer can start in an hour', false, 'This stops a script from filling the list.'),
  ('vendor_older_days', null, 90, 30, 365, 'lists', 'days', 'A booking moves from “Needs action” to “Older” after', true, 'Counted from the visit, or from the day it was booked. It stays in the list.'),
  ('home_vendors_max', null, 6, 1, 10, 'lists', 'count', 'Vendors shown under “Vendors you have used”', true, 'On the buyer’s home page. The rest are under “See all”.'),
  ('refund_stale_hours', null, 24, 1, 720, 'refunds', 'hours', 'Warn when a refund waits longer than', false, 'The refund is marked on the Payments page. Nothing is sent, changed or cancelled.')
) as v(key, now, def, lo, hi, grp, unit, label, app, help);

-- The settings that were here already get a default: the value before their first change. Prices and paying in parts keep Undo only.
update public.price_settings s
   set default_minor = coalesce((select c.old_value::integer from public.price_changes c where c.key = s.key and c.old_value ~ '^\d{1,9}$' order by c.id limit 1), s.value_minor)
 where s.default_minor is null and s.grp is not null and s.unit <> 'naira' and s.grp <> 'staged';

-- One place for each number.
update public.app_settings set value = value - 'daily_cap' - 'staff_hour' where key = 'admin_mail';
update public.app_settings set value = value - 'popup_days' - 'approval_over' - 'batch' where key = 'announcements';
delete from public.app_settings where key = 'trust.retention';

-- ── The settings page ────────────────────────────────────────────────────────

select public.migration_patch('544', 'public.admin_get_usage_settings()', array[
  $o$'min', s.min_minor, 'max', s.max_minor,$o$, $n$'min', s.min_minor, 'max', s.max_minor, 'default', s.default_minor, 'help', s.help,$n$]);
select public.migration_patch('544', 'public.admin_save_usage_setting(text,integer,text)', array[
  $o$  if s.buckets is not null then$o$, $n$  if public.price_of('mail_daily_cap') > public.price_of('mail_provider_daily_limit') then
    raise exception 'over_provider_limit' using errcode = '22023';
  end if;
  if s.buckets is not null then$n$]);
select public.migration_patch('544', 'public.price_record_change(text,text,text,text)', array[
  $o$perform public.notify_admins('system', 'A price setting was changed', 'Open Pricing to see what changed and why.',
      'price', p_key, '/admin/pricing/',$o$, $n$perform public.notify_admins('system', case when exists (select 1 from public.price_settings where key = p_key and not on_pricing) then 'A setting was changed' else 'A price setting was changed' end,
      'Open it to see what changed and why.', 'price', p_key, case when exists (select 1 from public.price_settings where key = p_key and not on_pricing) then '/usage-costs/' else '/admin/pricing/' end,$n$]);

create function public.admin_reset_usage_setting(p_key text, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v integer;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  select default_minor into v from public.price_settings where key = p_key and grp is not null;
  if v is null then raise exception 'no_default' using errcode = '22023'; end if;
  return public.admin_save_usage_setting(p_key, v, p_reason);
end;
$$;

-- ── Mail ─────────────────────────────────────────────────────────────────────

-- The email company's limit holds here too, whatever the row says.
select public.migration_patch('544', 'public.mail_setting(text,integer)', array[
  $o$  select coalesce((select (value ->> p_key)::integer from public.app_settings where key = 'admin_mail'), p_default);$o$,
  $n$  select case p_key when 'daily_cap' then least(public.usage_setting('mail_daily_cap', p_default), public.usage_setting('mail_provider_daily_limit', 100)) else public.usage_setting('mail_' || p_key, p_default) end;$n$]);
select public.migration_patch('544', 'public.admin_mail_home(text)', array[
  $o$'settings', (select value from public.app_settings where key = 'admin_mail')$o$,
  $n$'settings', (select value from public.app_settings where key = 'admin_mail') || jsonb_build_object('daily_cap', public.mail_setting('daily_cap', 40), 'staff_hour', public.mail_setting('staff_hour', 30), 'many_people', public.mail_setting('many_people', 20))$n$]);
select public.migration_patch('544', 'public.admin_mail_send(jsonb)', array[
  $o$if n > 20 and not$o$, $n$if n > public.mail_setting('many_people', 20) and not$n$]);
select public.migration_patch('544', 'public.mail_cleanup()', array[
  $o$created_at < now() - interval '12 months'$o$, $n$created_at < now() - make_interval(months => public.usage_setting('mail_keep_months', 12))$n$]);
drop function public.admin_save_mail_settings(integer, integer, text, text);
create function public.admin_save_mail_address(p_address text, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if length(coalesce(p_address, '')) > 160 then raise exception 'settings_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('admin_mail', jsonb_build_object('address', btrim(coalesce(p_address, '')))) on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'mail_settings', 'app_settings', null, jsonb_build_object('what', 'address', 'reason', left(btrim(p_reason), 300)));
  return jsonb_build_object('ok', true);
end;
$$;

-- ── Announcements ────────────────────────────────────────────────────────────

select public.migration_patch('544', 'public.announcement_run()', array[
  $o$  select least(greatest(coalesce((value ->> 'batch')::integer, 200), 10), 1000) into v_batch from public.app_settings where key = 'announcements';$o$,
  $n$  v_batch := public.usage_setting('announcement_batch', 200);$n$]);
select public.migration_patch('544', 'public.my_announcements(text)', array[
  $o$coalesce((select (value ->> 'popup_days')::integer from public.app_settings where key = 'announcements'), 3)$o$, $n$public.usage_setting('announcement_popup_days', 3)$n$]);
select public.migration_patch('544', 'public.admin_announcement_act(uuid,text,text)', array[
  $o$v_until interval := interval '7 days';$o$, $n$v_until interval := make_interval(days => public.usage_setting('announcement_banner_days', 7));$n$,
  $o$coalesce((select (value ->> 'approval_over')::integer from public.app_settings where key = 'announcements'), 0)$o$, $n$public.usage_setting('announcement_approval_over', 0)$n$]);
select public.migration_patch('544', 'public.announcement_may_whatsapp(public.announcements,uuid)', array[
  $o$s.whatsapp_day = (now() at time zone 'Africa/Lagos')::date)$o$, $n$s.whatsapp_day > (now() at time zone 'Africa/Lagos')::date - public.usage_setting('announcement_whatsapp_days', 1))$n$]);
select public.migration_patch('544', 'public.admin_announcements(text,integer)', array[
  $o$'settings', (select value from public.app_settings where key = 'announcements')$o$,
  $n$'settings', (select value from public.app_settings where key = 'announcements') || jsonb_build_object('popup_days', public.usage_setting('announcement_popup_days', 3), 'approval_over', public.usage_setting('announcement_approval_over', 0),
      'whatsapp_days', public.usage_setting('announcement_whatsapp_days', 1), 'banner_days', public.usage_setting('announcement_banner_days', 7))$n$]);
drop function public.admin_save_announcement_settings(integer, integer, integer, text[], text);
create function public.admin_save_announcement_sites(p_domains text[], p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_domains is null or cardinality(p_domains) > 30 or exists (select 1 from unnest(p_domains) d where d is null or d !~ '^([a-z0-9-]+\.)+[a-z]{2,24}$') then raise exception 'settings_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('announcements', jsonb_build_object('domains', to_jsonb(p_domains))) on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'announcement_settings', 'app_settings', null, jsonb_build_object('domains', to_jsonb(p_domains), 'reason', left(btrim(p_reason), 300)));
  return jsonb_build_object('ok', true);
end;
$$;

-- ── Accounts and appeals ─────────────────────────────────────────────────────

-- The tables keep the widest value the setting can have.
alter table public.account_appeals drop constraint account_appeals_body_check, drop constraint account_appeals_photos_check;
alter table public.account_appeals add constraint account_appeals_body_check check (length(btrim(body)) between 10 and 4000), add constraint account_appeals_photos_check check (cardinality(photos) <= 5);
select public.migration_patch('544', 'public.my_appeal_send(uuid,text,text[])', array[
  $o$not between 10 and 1000 then$o$, $n$not between 10 and public.usage_setting('appeal_text_max', 1000) then$n$,
  $o$cardinality(v_photos) > 3 then$o$, $n$cardinality(v_photos) > public.usage_setting('appeal_photos_max', 3) then$n$]);
-- A stopped account can read only this, so the two limits travel with it.
select public.migration_patch('544', 'public.my_account_state()', array[
  $o$    'since', s.set_at, 'until', s.until,$o$, $n$    'since', s.set_at, 'until', s.until, 'appeal_text', public.usage_setting('appeal_text_max', 1000), 'appeal_photos', public.usage_setting('appeal_photos_max', 3),$n$]);
select public.migration_patch('544', 'public.account_staff_check(uuid,text,timestamptz)', array[
  $o$now() + interval '7 days 1 hour'$o$, $n$now() + make_interval(days => public.usage_setting('support_suspend_days', 7), hours => 1)$n$,
  $o$now() + interval '30 days 1 hour'$o$, $n$now() + make_interval(days => public.usage_setting('support_restrict_days', 30), hours => 1)$n$]);
select public.migration_patch('544', 'public.admin_account_view(uuid)', array[
  $o$'can_ban', v_super,$o$, $n$'can_ban', v_super, 'restrict_days', public.usage_setting('support_restrict_days', 30), 'suspend_days', public.usage_setting('support_suspend_days', 7),$n$]);

-- ── Trust ────────────────────────────────────────────────────────────────────

select public.migration_patch('544', 'public.trust_days(text,integer)', array[
  $o$  select coalesce((select (value ->> p_key)::integer from public.app_settings where key = 'trust.retention'), p_default);$o$, $n$  select public.usage_setting('trust_' || p_key, p_default);$n$]);
drop function public.admin_save_trust_retention(integer, integer, text);
select public.migration_patch('544', 'public.trust_flag(text,text,uuid[],jsonb,integer,text)', array[
  $o$decided_at > now() - interval '30 days'$o$, $n$decided_at > now() - make_interval(days => public.usage_setting('trust_quiet_days', 30))$n$]);
select public.migration_patch('544', 'public.trust_apply(uuid)', array[
  $o$'sign_in', now() + interval '1 hour', f.id)$o$, $n$'sign_in', now() + make_interval(mins => public.usage_setting('trust_block_minutes', 60)), f.id)$n$,
  $o$now() + interval '1 day', null)$o$, $n$now() + make_interval(days => public.usage_setting('trust_restrict_days', 1)), null)$n$,
  $o$now() + interval '7 days', null)$o$, $n$now() + make_interval(days => public.usage_setting('trust_suspend_days', 7)), null)$n$]);
select public.migration_patch('544', 'public.trust_step_up_open(uuid)', array[
  $o$t.since > now() - interval '7 days'$o$, $n$t.since > now() - make_interval(days => public.usage_setting('trust_step_up_days', 7))$n$]);
select public.migration_patch('544', 'public.trust_cleanup()', array[
  $o$since < now() - interval '7 days'$o$, $n$since < now() - make_interval(days => public.usage_setting('trust_step_up_days', 7))$n$]);
-- The rules have their own editor. It now shows what each rule started as, and can go back to it.
alter table public.trust_rules add column defaults jsonb;
update public.trust_rules set defaults = jsonb_build_object('threshold', threshold, 'minutes', minutes, 'severity', severity, 'score', score, 'action', action, 'enabled', enabled) where key is not null;
select public.migration_patch('544', 'public.admin_trust_settings()', array[
  $o$'feature', feature, 'enabled', enabled)$o$, $n$'feature', feature, 'enabled', enabled, 'defaults', defaults)$n$]);
create function public.admin_reset_trust_rule(p_key text, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  select defaults into d from public.trust_rules where key = p_key;
  if d is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return public.admin_save_trust_rule(p_key, (d ->> 'threshold')::integer, (d ->> 'minutes')::integer, d ->> 'severity', (d ->> 'score')::integer, d ->> 'action', (d ->> 'enabled')::boolean, p_reason);
end;
$$;

-- ── Blog ─────────────────────────────────────────────────────────────────────

select public.migration_patch('544', 'public.admin_post_save(uuid,jsonb,boolean)', array[
  $o$interval '1 hour') >= 30 then$o$, $n$interval '1 hour') >= public.usage_setting('blog_drafts_per_hour', 30) then$n$,
  $o$saved_at > now() - interval '10 minutes'$o$, $n$saved_at > now() - make_interval(mins => public.usage_setting('blog_revision_minutes', 10))$n$,
  $o$order by saved_at desc, id offset 10)$o$, $n$order by saved_at desc, id offset public.usage_setting('blog_revisions', 10))$n$]);
select public.migration_patch('544', 'public.admin_post_preview(uuid)', array[
  $o$v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');$o$, $n$v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_days integer := public.usage_setting('blog_preview_days', 7);$n$,
  $o$v.id, now() + interval '7 days', auth.uid())$o$, $n$v.id, now() + make_interval(days => v_days), auth.uid())$n$,
  $o$'days', 7))$o$, $n$'days', v_days))$n$,
  $o$'expires_at', now() + interval '7 days')$o$, $n$'expires_at', now() + make_interval(days => v_days))$n$]);
select public.migration_patch('544', 'public.admin_posts(text,timestamptz)', array[
  $o$'writers_publish', public.post_writers_publish(),$o$, $n$'writers_publish', public.post_writers_publish(), 'limits', jsonb_build_object('autosave_seconds', public.usage_setting('blog_autosave_seconds', 4), 'preview_days', public.usage_setting('blog_preview_days', 7), 'revisions', public.usage_setting('blog_revisions', 10)),$n$]);

do $$
declare f text;
begin
  foreach f in array array['admin_reset_usage_setting(text, text)', 'admin_save_mail_address(text, text)', 'admin_save_announcement_sites(text[], text)', 'admin_reset_trust_rule(text, text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end;
$$;

notify pgrst, 'reload schema';
