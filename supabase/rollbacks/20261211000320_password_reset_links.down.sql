drop trigger if exists on_password_change_void_reset_links on auth.users;
drop function if exists public.password_reset_void();
drop function if exists public.password_reset_consume(text);
drop function if exists public.password_reset_issue(text, text);
drop table if exists public.password_reset_tokens;
