-- Numbers already removed stay removed; only the way to remove more goes.
drop trigger if exists whatsapp_outbox_retired_number on public.whatsapp_outbox;
drop function if exists public.whatsapp_outbox_retired_number();
drop function if exists public.admin_unlink_test_number(uuid, text, text);
drop function if exists public.service_remove_whatsapp_number(uuid);
drop function if exists public.unlink_whatsapp_number(uuid, text);
drop function if exists public.account_code_consume(uuid, text);
drop function if exists public.account_code_issue(uuid, text);
drop function if exists public.account_has_password(uuid);
drop function if exists public.auth_throttle_success(text[], text[]);
drop function if exists public.auth_throttle_begin(text[], boolean);
drop table if exists public.account_email_codes;
drop table if exists public.auth_throttle;
