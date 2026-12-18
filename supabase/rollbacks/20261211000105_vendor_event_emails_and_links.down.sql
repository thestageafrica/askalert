-- Rollback of 20261211000105_vendor_event_emails_and_links.
-- Stored notification links that were repaired are not changed back (the new shapes are the only ones the site serves).
drop trigger if exists notifications_vendor_event_email on public.notifications;
drop trigger if exists notifications_normalize_link on public.notifications;
drop function if exists public.vendor_event_email_enqueue();
drop function if exists public.notifications_normalize_link();
drop function if exists public.normalize_web_link(text);

-- Waiting event emails cannot be sent by the older code, so they are dropped.
delete from public.vendor_status_emails
 where kind not in ('submitted', 'needs_info', 'approved', 'reinstated', 'rejected', 'suspended');
drop function if exists public.vendor_event_email_kind(text, text);
alter table public.vendor_status_emails drop constraint if exists vendor_status_emails_kind_check;
alter table public.vendor_status_emails
  add constraint vendor_status_emails_kind_check
  check (kind in ('submitted', 'needs_info', 'approved', 'reinstated', 'rejected', 'suspended'));

delete from public.app_settings where key = 'notifications.vendor_event_email';

create or replace function public.set_notification_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_key = 'notifications.vendor_status_email' then
    if p_value is null or jsonb_typeof(p_value -> 'enabled') is distinct from 'boolean' then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('enabled', (p_value ->> 'enabled')::boolean);
  else
    raise exception 'unknown_setting' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'notification_setting_changed', 'app_settings', null,
          jsonb_build_object('key', p_key, 'value', p_value));
end;
$$;

create or replace function public.claim_vendor_status_emails(p_limit integer default 20)
returns table (outbox_id uuid, user_id uuid, kind text, title text, body text, url text, email text,
               email_verified boolean, preferences jsonb, email_enabled boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_enabled boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select coalesce((s.value ->> 'enabled')::boolean, false) into v_enabled
  from public.app_settings s where s.key = 'notifications.vendor_status_email';
  return query
  with picked as (
    select e.id from public.vendor_status_emails e
    where e.status = 'pending'
      and (e.not_before is null or e.not_before <= now())
      and (e.claimed_at is null or e.claimed_at < now() - interval '5 minutes')
    order by e.created_at
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update skip locked
  ),
  marked as (
    update public.vendor_status_emails e set claimed_at = now() from picked where e.id = picked.id
    returning e.id, e.user_id, e.kind, e.notification_id
  )
  select m.id, m.user_id, m.kind, n.title, n.body, n.url, u.email::text, (u.email_confirmed_at is not null),
         jsonb_build_object('channels_by_event', p.channels_by_event, 'quiet_hours', p.quiet_hours),
         coalesce(v_enabled, false)
  from marked m
  join public.notifications n on n.id = m.notification_id
  left join auth.users u on u.id = m.user_id
  left join public.notification_preferences p on p.user_id = m.user_id::text
  order by m.id;
end;
$$;
revoke all on function public.claim_vendor_status_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_vendor_status_emails(integer) to service_role;

drop function if exists public.buyer_milestone_copy(text);
alter function public.buyer_milestone_copy_base(text) rename to buyer_milestone_copy;
