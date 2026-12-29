-- Down for 20261211000430_club_join_codes.sql. Members stay; how they joined and their consent version are dropped.
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.club_join(text)', $x$  if public.feature_on('club_whatsapp_join') then raise exception 'join_by_code' using errcode = '22023'; end if;
$x$, ''),
    ('public.my_club(text)', $x$ 'by_code', public.feature_on('club_whatsapp_join'), 'code_minutes', public.usage_setting('club_code_minutes', 15),$x$, ''),
    ('public.admin_club_collect(uuid,text)', $x$ and not public.feature_on('club_whatsapp_join') then$x$, ' then'),
    ('public.admin_club_collect(uuid,text)', $x$case when exists (select 1 from public.club_members where user_id = o.user_id and side = 'import') then 'You collected your order. You are now an Ivy Club Member.' else 'You collected your order.' end$x$, $x$'You collected your order. You are now an Ivy Club Member.'$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(replace(c.was, chr(13), '') in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, replace(c.was, chr(13), ''), c.becomes);
  end loop;
end $do$;
drop function if exists public.club_join_from_whatsapp(text, text, text, uuid);
drop function if exists public.club_group_assign(uuid, text);
drop function if exists public.club_join_code_start(text, text, text);
alter table public.club_members drop column if exists group_given_at, drop column if exists group_id, drop column if exists consented_at,
  drop column if exists consent_version, drop column if exists joined_via;
drop table if exists public.club_join_codes;
drop table if exists public.club_groups;
delete from public.price_settings where key in ('club_code_minutes', 'club_codes_account_hour', 'club_codes_device_hour');
delete from public.feature_switches where key = 'club_whatsapp_join';

notify pgrst, 'reload schema';
