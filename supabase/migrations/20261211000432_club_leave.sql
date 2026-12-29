-- Leaving the club, and the staff list of people who may still be in a WhatsApp group. Nothing here can take anyone out of a group.
-- Down: supabase/rollbacks/20261211000432_club_leave.down.sql

create table public.club_departures (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  side       text not null check (side in ('import', 'export')),
  group_id   uuid references public.club_groups (id),
  left_at    timestamptz not null default timezone('utc', now()),
  cleared_at timestamptz,
  cleared_by uuid,
  cleared_as text check (cleared_as in ('removed', 'rejoined'))
);
create index club_departures_open_idx on public.club_departures (side, left_at desc) where cleared_at is null;
alter table public.club_departures enable row level security;
revoke all on public.club_departures from anon, authenticated;
grant select, insert, update, delete on public.club_departures to service_role;
create policy club_departures_service on public.club_departures to service_role using (true) with check (true);

create function public.club_leave(p_side text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller(p_side); m public.club_members; v_in_group boolean; v_id uuid := gen_random_uuid(); v_text text;
begin
  perform pg_advisory_xact_lock(hashtext('club_join:' || v_uid::text || p_side));
  delete from public.club_members where user_id = v_uid and side = p_side returning * into m;
  if m.user_id is null then return jsonb_build_object('ok', true, 'in_group', false); end if;
  v_in_group := m.group_id is not null;
  update public.club_join_codes set status = 'cancelled' where user_id = v_uid and side = p_side and status = 'pending';
  delete from public.club_wishes w using public.club_products p where p.id = w.product_id and w.user_id = v_uid and p.side = p_side;
  if p_side = 'import' then
    delete from public.club_watchers where user_id = v_uid;
    update public.club_interest i set status = 'withdrawn', updated_at = timezone('utc', now())
     where i.user_id = v_uid and i.status = 'active' and not exists (select 1 from public.club_orders o where o.batch_id = i.batch_id and o.user_id = v_uid and o.status in ('paid', 'reserved'));
  end if;
  if v_in_group then
    insert into public.club_departures (id, user_id, side, group_id) values (v_id, v_uid, p_side, m.group_id);
  end if;
  v_text := 'You have left Ivy Club.' || case when v_in_group then ' Please leave the WhatsApp group too: we cannot do that for you.' else '' end;
  perform public.club_tell(v_uid, p_side, 'You have left Ivy Club', v_text, 'club.left:' || v_id::text);
  if v_in_group then perform public.club_whatsapp_in_window(v_uid, v_text, 'club-left:' || v_id::text); end if;
  return jsonb_build_object('ok', true, 'in_group', v_in_group);
end;
$$;
revoke all on function public.club_leave(text) from public, anon;
grant execute on function public.club_leave(text) to authenticated;

-- Someone who comes back is a member again, so they are no longer on the list.
create function public.club_member_returned()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.club_departures set cleared_at = timezone('utc', now()), cleared_as = 'rejoined' where user_id = new.user_id and side = new.side and cleared_at is null;
  return null;
end;
$$;
revoke all on function public.club_member_returned() from public, anon, authenticated;
create trigger club_member_returned after insert on public.club_members for each row execute function public.club_member_returned();

create function public.admin_club_groups(p_side text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  if p_side not in ('import', 'export') then raise exception 'side_invalid' using errcode = '22023'; end if;
  perform public.staff_read_record('club_groups', null);
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'label', g.label, 'status', g.status, 'notes', g.notes, 'created_at', g.created_at,
        'masked', 'chat.whatsapp.com/…' || right(g.invite_link, 4), 'members', (select count(*) from public.club_members m where m.group_id = g.id)) order by g.created_at desc)
      from public.club_groups g where g.side = p_side), '[]'::jsonb),
    'joined', (select count(*) from public.club_members where side = p_side),
    'given', (select count(*) from public.club_members where side = p_side and group_id is not null),
    'waiting', public.club_waiting_for_link(p_side),
    'left', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'code', p.public_code, 'left_at', d.left_at, 'group', g.label) order by d.left_at desc)
      from public.club_departures d left join public.profiles p on p.id = d.user_id left join public.club_groups g on g.id = d.group_id
      where d.side = p_side and d.cleared_at is null), '[]'::jsonb));
end;
$$;
create function public.club_waiting_for_link(p_side text)
returns bigint language sql stable security definer set search_path = public as $$
  select count(*) from public.club_members where side = p_side and joined_via = 'whatsapp' and group_id is null;
$$;
revoke all on function public.club_waiting_for_link(text) from public, anon, authenticated;
revoke all on function public.admin_club_groups(text) from public, anon;
grant execute on function public.admin_club_groups(text) to authenticated;

create function public.admin_club_left_removed(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  update public.club_departures set cleared_at = timezone('utc', now()), cleared_by = auth.uid(), cleared_as = 'removed' where id = p_id and cleared_at is null;
  if not found then raise exception 'departure_not_found' using errcode = '22023'; end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'club_group_removed', 'club_departures', p_id, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_club_left_removed(uuid) from public, anon;
grant execute on function public.admin_club_left_removed(uuid) to authenticated;

do $do$
declare v_def text := replace(pg_get_functiondef('public.admin_club_overview(text)'::regprocedure), chr(13), '');
begin
  if position('''testers'', (select' in v_def) = 0 then raise exception 'admin_club_overview did not match'; end if;
  execute replace(v_def, '''testers'', (select', '''waiting_for_link'', public.club_waiting_for_link(p_side), ''testers'', (select');
end $do$;

notify pgrst, 'reload schema';
