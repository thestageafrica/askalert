-- Undo 532. The links, their history, the counts and who was invited are deleted. Put the older process-jobs back first.
drop function public.my_whatsapp_window(text);
alter function public.my_whatsapp_window_pre532(text) rename to my_whatsapp_window;
grant execute on function public.my_whatsapp_window(text) to authenticated;
select public.migration_patch('532', 'public.vendor_status_notify()', array[
  $o$'Leads are open. You can reply to them now.' || public.channel_approval_line(new.user_id);$o$, $n$'Leads are open. You can reply to them now.';$n$]);
drop function public.channel_approval_line(uuid);
drop trigger channel_switch_guard on public.feature_switches;
drop function public.channel_whatsapp_invite(uuid), public.channel_card_close(text), public.channel_card_for(uuid, text), public.channel_click(text), public.channel_public(),
  public.admin_channel_settings(), public.admin_save_channel_setting(text, text, text), public.channel_switch_guard(), public.channel_on();
drop table public.channel_invites, public.channel_clicks, public.channel_changes, public.channel_settings;
alter table public.whatsapp_identities drop column channel_invited_at;
delete from public.feature_switches where key = 'channel_enabled';
