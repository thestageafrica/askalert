-- Rollback for 20260406000006_deep_links_p120q
-- Drops resolve_deep_link, the 8-arg notify() and restores the 6-arg version
-- from the previous migration. URL data already rewritten cannot be restored.

drop function if exists public.notify(text, text, text, jsonb, text, text, text, text);
drop function if exists public.resolve_deep_link(text, text, text, text);

-- Restore template deep_link values to the previous (broken) ones.
update public.notification_templates set deep_link = '/app/?tab=plan'
  where event_key in ('admin.reset_usage', 'admin.grant_plan', 'admin.revoke_plan');

update public.notification_templates set deep_link = '/app/?tab=credits'
  where event_key in ('admin.grant_credits', 'admin.revoke_credits');

update public.notification_templates set deep_link = '/app/?help=1'
  where event_key in ('admin.suspend_user', 'admin.unsuspend_user');

update public.notification_templates set deep_link = '/vendor/?tab=home'
  where event_key = 'vendor.approved';

update public.notification_templates set deep_link = '/vendor/?tab=profile'
  where event_key in ('vendor.needs_info', 'vendor.rejected');

-- The 6-arg notify() from migration 20260406000005 is still present.
