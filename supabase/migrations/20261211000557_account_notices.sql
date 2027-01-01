-- Account notices reach the person in every bell they use, the actions that said nothing say something, and Appeals has a number.
-- No amount, fee, payment or payout changes here. Nothing is blocked or opened by this file.
--   * account_tell wrote only to the vendor bell when the person had any vendor profile, also an unfinished one
--   * told now and silent before: a WhatsApp number taken off, a club business checked or unchecked, a role put back to waiting,
--     payouts opened or set to wait on a stopped account, a staff role changed or a staff account stopped (to that member of staff)
--   * a second suspend or restore in the same hour was swallowed as a repeat
--   * a new appeal goes to super admins too; the member of staff who decides one gets a line of their own
-- Down: supabase/rollbacks/20261211000557_account_notices.down.sql

-- Which bells a person uses: always the buyer one, and the vendor one when they have a vendor profile that was sent in.
create function public.account_bells(p_user uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select array['buyer'] || case when exists (select 1 from public.vendor_profiles where user_id = p_user and status::text <> 'draft') then array['vendor'] else '{}'::text[] end;
$$;

-- In the app only: a plain line for the person, never the staff note.
create function public.account_note(p_user uuid, p_title text, p_body text, p_key text) returns void language plpgsql security definer set search_path to 'public' as $$
declare m text;
begin
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then return; end if;
  foreach m in array public.account_bells(p_user) loop
    perform public.notify(p_user::text, m, 'account.notice', jsonb_build_object('title', p_title, 'body', p_body), case m when 'vendor' then '/vendor/account/' else '/app/account/' end, p_key || ':' || m);
  end loop;
end;
$$;

-- To one member of staff, in the admin bell.
create function public.staff_note(p_staff uuid, p_title text, p_body text, p_link text, p_key text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_staff is null then return; end if;
  perform public.notify_admins(p_type => 'system', p_title => p_title, p_body => p_body, p_deep_link => p_link, p_dedupe_key => p_key, p_audience => 'admin', p_audience_admin_id => p_staff);
end;
$$;

select public.migration_patch('557', 'public.account_tell(uuid,text,text,text)', array[
  $o$  perform public.notify(p_user::text, v_mode, 'account.notice', jsonb_build_object('title', p_title, 'body', p_body), case v_mode when 'vendor' then '/vendor/account/' else '/app/account/' end, p_key);$o$,
  $n$  perform public.account_note(p_user, p_title, p_body, p_key);$n$]);

select public.migration_patch('557', 'public.my_appeal_send(uuid,text,text[])', array[
  $o$p_audience => 'role', p_audience_role => 'admin_support');$o$,
  $n$p_audience => 'role', p_audience_role => 'admin_support');
  perform public.notify_admins(p_type => 'system', p_title => 'A new appeal', p_body => 'Someone asked us to look again at an action on their account.', p_deep_link => '/appeals/',
    p_dedupe_key => 'appeal:' || v_id::text || ':super', p_audience => 'role', p_audience_role => 'admin_super');$n$]);

select public.migration_patch('557', 'public.admin_decide_appeal(uuid,boolean,text,text)', array[
  $o$v_answer, 'appeal_done:' || a.id);$o$,
  $n$v_answer, 'appeal_done:' || a.id);
  perform public.staff_note(auth.uid(), 'You answered an appeal', case when p_overturn then 'You accepted it. The account works again and the person has your answer.' else 'You kept the decision. The person has your answer.' end,
    '/users/detail/?id=' || a.user_id, 'appeal_decided:' || a.id);$n$]);

select public.migration_patch('557', 'public.admin_account_payouts(uuid,boolean,text)', array[
  $o$'{}', 'other', p_note, '', null, auth.uid());$o$,
  $n$'{}', 'other', p_note, '', null, auth.uid());
  perform public.account_note(p_user_id, case when p_open then 'Your payouts can go again' else 'Your payouts are waiting' end,
    case when p_open then 'AskAlert staff opened payouts on your account. They follow the usual steps.' else 'AskAlert staff set your payouts to wait while your account is checked. No amount changes.' end, 'account_payouts:' || gen_random_uuid());$n$]);

select public.migration_patch('557', 'public.admin_release_verified_phone(uuid,text)', array[
  $o$  return jsonb_build_object('released', true, 'id', v_active.id);$o$,
  $n$  perform public.account_note(p_user_id, 'Your WhatsApp number was taken off', 'AskAlert staff took the verified number off your account. Add your number again to get messages on WhatsApp.', 'phone_released:' || v_active.id);
  return jsonb_build_object('released', true, 'id', v_active.id);$n$]);

select public.migration_patch('557', 'public.admin_verify_club_business(uuid,boolean,integer,text)', array[
  $o$          jsonb_build_object('verified', p_verified, 'max_units', p_max_units));$o$,
  $n$          jsonb_build_object('verified', p_verified, 'max_units', p_max_units));
  perform public.account_note(p_user_id, case when p_verified then 'Your business is verified' else 'Your business is no longer verified' end,
    case when p_verified then 'You can use the business limits in the Ivy Club now.' else 'The usual Ivy Club limits apply again. Contact support if you have a question.' end, 'club_business:' || gen_random_uuid());$n$]);

select public.migration_patch('557', 'public.admin_set_user_role_status(uuid,text,text,text)', array[
  $o$'YYYY-MM-DD-HH24')$o$, $n$'YYYY-MM-DD-HH24-MI-SS')$n$,
  $o$  if v_event_key is not null then$o$,
  $n$  if p_status = 'pending' then
    perform public.account_note(p_user_id, 'Your ' || p_role || ' account is being checked', 'AskAlert staff are looking at it. We tell you here when it is done.', 'role_pending:' || gen_random_uuid());
  end if;
  if v_event_key is not null then$n$]);

select public.migration_patch('557', 'public.staff_set_role(uuid,uuid,text)', array[
  $o$jsonb_build_object('from', v_old, 'to', p_role));$o$,
  $n$jsonb_build_object('from', v_old, 'to', p_role));
  perform public.staff_note(p_user_id, 'Your staff role changed', 'You are now: ' || replace(replace(p_role, 'admin_', ''), '_', ' ') || '. Some pages may look different.', '/', 'staff_role:' || gen_random_uuid());$n$]);

select public.migration_patch('557', 'public.staff_set_active(uuid,uuid,boolean)', array[
  $o$    'user_roles', p_user_id, '{}'::jsonb);$o$,
  $n$    'user_roles', p_user_id, '{}'::jsonb);
  if p_active then perform public.staff_note(p_user_id, 'Your staff account is open again', 'You can use the admin app as before.', '/', 'staff_active:' || gen_random_uuid()); end if;$n$]);

-- Appeals: how many are not answered and came after this member of staff last opened the page.
alter table public.admin_page_seen drop constraint admin_page_seen_page_check;
alter table public.admin_page_seen add constraint admin_page_seen_page_check check (page in ('/requests', '/bookings', '/users', '/appeals'));
select public.migration_patch('557', 'public.admin_page_opened(text)', array[
  $o$('/requests', '/bookings', '/users')$o$, $n$('/requests', '/bookings', '/users', '/appeals')$n$]);
select public.migration_patch('557', 'public.admin_menu_counts()', array[
  $o$      '/users', (select count(*) from public.profiles p$o$,
  $n$      '/appeals', (select count(*) from public.account_appeals a where a.status = 'open' and a.created_at > coalesce((select s.seen_at from public.admin_page_seen s where s.user_id = auth.uid() and s.page = '/appeals'), '-infinity')),
      '/users', (select count(*) from public.profiles p$n$]);

revoke all on function public.account_bells(uuid) from public, anon, authenticated;
revoke all on function public.account_note(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.staff_note(uuid, text, text, text, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
