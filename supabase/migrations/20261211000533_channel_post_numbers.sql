-- The numbers for the weekly Channel post: how many requests came in for each kind of service, without anybody in them. A count under 5 is put
-- with "other", and under 20 in total nothing is given. The words are written on the admin screen and never stored: only who asked, when and for
-- which days.
-- Down: supabase/rollbacks/20261211000533_channel_post_numbers.down.sql

create function public.admin_channel_numbers(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_groups jsonb;
  v_other bigint;
  v_total bigint;
begin
  -- The staff who edit the public pages.
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 or p_to > (now() at time zone 'Africa/Lagos')::date then
    raise exception 'period_invalid' using errcode = '22023';
  end if;
  with n as (
    -- The index on created_at is used: the days are turned into Lagos midnights, not the column.
    select r.category_slug as slug, count(*) as c from public.requests r
     where r.created_at >= p_from::timestamp at time zone 'Africa/Lagos' and r.created_at < (p_to + 1)::timestamp at time zone 'Africa/Lagos' and r.status::text <> 'draft'
     group by 1
  ), named as (
    select coalesce((select k.name from public.categories k where k.slug = n.slug limit 1), initcap(replace(n.slug, '-', ' '))) as name, n.c from n where n.slug is not null and n.c >= 5
  )
  select (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'count', c) order by c desc, name), '[]'::jsonb) from named),
         (select coalesce(sum(c), 0) from n) - (select coalesce(sum(c), 0) from named), (select coalesce(sum(c), 0) from n)
    into v_groups, v_other, v_total;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'channel_numbers_read', 'requests', null, jsonb_build_object('from', p_from, 'to', p_to));
  if v_total < 20 then return jsonb_build_object('enough', false); end if;
  -- A small rest is left out altogether, and no total is given that would show it.
  return jsonb_build_object('enough', true, 'groups', v_groups, 'other', case when v_other >= 5 then v_other end);
end;
$$;
revoke all on function public.admin_channel_numbers(date, date) from public, anon;
grant execute on function public.admin_channel_numbers(date, date) to authenticated;
