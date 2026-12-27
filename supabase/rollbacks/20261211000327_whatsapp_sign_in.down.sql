drop function if exists public.wa_login_claim(text, boolean);
drop function if exists public.wa_login_reply(text, boolean, text);
drop function if exists public.wa_login_code(text, text, text, text);
drop function if exists public.wa_login_start(text, text, text, uuid, uuid, text, text, text, text);
drop function if exists public.wa_login_owner(text);
drop table if exists public.wa_logins;
notify pgrst, 'reload schema';
