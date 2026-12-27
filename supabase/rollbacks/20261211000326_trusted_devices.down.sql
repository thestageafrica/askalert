drop trigger if exists on_password_change_forget_devices on auth.users;
drop function if exists public.forget_devices_on_password_change();
drop function if exists public.device_remove(uuid, uuid);
drop function if exists public.device_list(uuid);
drop function if exists public.device_visit(uuid, text, text, text, uuid, boolean);
drop table if exists public.account_device_sessions;
alter table public.mfa_session_passes drop column if exists device_id;
drop table if exists public.account_devices;
notify pgrst, 'reload schema';
