-- Ivy Club fixes found in docs/PHASE_15B_REVIEW.md: a member's budget and price ceiling stay with the member, pickup codes come
-- from a secure generator, the demonstration shipment is for testers, and the headline makes no price claim.
-- Down: supabase/rollbacks/20261211000418_club_privacy_fixes.down.sql

-- Six digits from the database's secure random source.
create function public.club_pickup_code()
returns text language sql volatile set search_path = public as $$
  select lpad((('x' || right(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint % 1000000)::text, 6, '0');
$$;
revoke all on function public.club_pickup_code() from public, anon, authenticated;

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.admin_add_club_milestone(uuid,text,text,date,date)', $x$lpad((floor(random() * 1000000))::integer::text, 6, '0')$x$, $x$public.club_pickup_code()$x$),
    -- A ceiling that only one or two members gave would show what they are willing to pay.
    ('public.admin_club_demand(uuid)', $x$and status = 'active' group by 1) c)$x$, $x$and status = 'active' group by 1 having count(*) >= 3) c)$x$),
    ('public.admin_club_requests(uuid,text)', $x$
      'budget_minor', case when public.has_admin_role(array['admin_super', 'admin_finance']) then budget_minor end,$x$, ''),
    ('public.club_set_interest(uuid,integer,integer)', $x$if b.id is null or not p.published or$x$,
      $x$if b.id is null or not p.published or (p.demo and not exists (select 1 from public.club_testers where user_id = v_uid)) or$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(replace(c.was, chr(13), '') in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, replace(c.was, chr(13), ''), c.becomes);
  end loop;
end $do$;

-- "Insider prices" is a price claim with nothing behind it. A headline a super admin already changed is left alone.
update public.club_settings set headline = 'Group shipments for members' where side = 'import' and headline = 'Group imports at insider prices';

notify pgrst, 'reload schema';
