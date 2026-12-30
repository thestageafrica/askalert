-- The bell in the admin header: notices of the same kind are one line with a number, and one kind can be marked as read.
-- Down: supabase/rollbacks/20261211000519_notice_groups.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('519', p_sig, p_pairs);
$$;

/** What makes two notices the same kind: the type and the title, without the numbers in it. */
create function public.notice_kind(p_type text, p_title text)
returns text language sql immutable set search_path = public as $$
  select p_type || ':' || lower(regexp_replace(p_title, '[0-9]+', '#', 'g'));
$$;
revoke all on function public.notice_kind(text, text) from public, anon, authenticated;

/** The caller's unread notices, one row for each kind: the newest one, and how many. The worst severity is kept, so nothing critical hides in a group. */
create function public.admin_notice_groups()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('kind', g.kind, 'count', g.n, 'id', g.id, 'type', g.type, 'severity', case g.worst when 2 then 'critical' when 1 then 'warn' else 'info' end, 'title', g.title, 'body', g.body,
             'entityType', g.entity_type, 'entityId', g.entity_id, 'deepLink', g.deep_link, 'createdAt', g.created_at, 'readAt', null) order by g.created_at desc, g.id)
      from (select distinct on (k.kind) k.*, count(*) over (partition by k.kind) as n, max(case k.severity when 'critical' then 2 when 'warn' then 1 else 0 end) over (partition by k.kind) as worst
              from (select n.*, public.notice_kind(n.type, n.title) as kind from public.admin_notifications n
                      left join public.admin_notification_reads r on r.notification_id = n.id and r.admin_id = auth.uid()
                     where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
                       and (n.expires_at is null or n.expires_at > timezone('utc', now())) and r.read_at is null) k
             order by k.kind, k.created_at desc, k.id) g), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_notice_groups() from public, anon;
grant execute on function public.admin_notice_groups() to authenticated;

select pg_temp.patch('public.admin_list_notifications(integer, integer, boolean, text, text)', array[
  $a$    'attention', coalesce(v_attention, 0),$a$, $b$    'attention', coalesce(v_attention, 0),
    'groups', public.admin_notice_groups(),$b$]);

/** Marks one kind as read, for the caller only. */
create function public.admin_mark_notice_kind_read(p_kind text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then raise exception 'not_admin'; end if;
  insert into public.admin_notification_reads (notification_id, admin_id, read_at)
  select n.id, auth.uid(), timezone('utc', now()) from public.admin_notifications n
    left join public.admin_notification_reads r on r.notification_id = n.id and r.admin_id = auth.uid()
   where public.notice_kind(n.type, n.title) = p_kind and public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id) and r.read_at is null
  on conflict (notification_id, admin_id) do update set read_at = coalesce(public.admin_notification_reads.read_at, excluded.read_at);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.admin_mark_notice_kind_read(text) from public, anon;
grant execute on function public.admin_mark_notice_kind_read(text) to authenticated;
notify pgrst, 'reload schema';
