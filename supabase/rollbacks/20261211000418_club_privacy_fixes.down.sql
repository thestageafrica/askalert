-- Down for 20261211000418_club_privacy_fixes.sql
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.admin_add_club_milestone(uuid,text,text,date,date)', $x$public.club_pickup_code()$x$, $x$lpad((floor(random() * 1000000))::integer::text, 6, '0')$x$),
    ('public.admin_club_demand(uuid)', $x$ having count(*) >= 3) c)$x$, $x$) c)$x$),
    ('public.admin_club_requests(uuid,text)', $x$'quantity', quantity,$x$, $x$'quantity', quantity,
      'budget_minor', case when public.has_admin_role(array['admin_super', 'admin_finance']) then budget_minor end,$x$),
    ('public.club_set_interest(uuid,integer,integer)', $x$ or (p.demo and not exists (select 1 from public.club_testers where user_id = v_uid))$x$, '')
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, replace(c.becomes, chr(13), ''));
  end loop;
end $do$;
drop function if exists public.club_pickup_code();
update public.club_settings set headline = 'Group imports at insider prices' where side = 'import' and headline = 'Group shipments for members';

notify pgrst, 'reload schema';
