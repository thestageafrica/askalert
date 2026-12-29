-- WhatsApp group links: staff keep them, a joined member of that side gets one. The link is never in the audit log, a notice or a
-- queued message: the sender asks for it at the moment of sending. Down: supabase/rollbacks/20261211000431_club_group_links.down.sql

create function public.my_club_group(p_side text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller(p_side); v_group uuid;
begin
  if not public.feature_on('club_whatsapp_join') then return jsonb_build_object('status', 'off', 'link', null); end if;
  if not exists (select 1 from public.club_members where user_id = v_uid and side = p_side) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  v_group := public.club_group_assign(v_uid, p_side);
  return jsonb_build_object('status', case when v_group is null then 'waiting' else 'ready' end, 'link', (select invite_link from public.club_groups where id = v_group));
end;
$$;
revoke all on function public.my_club_group(text) from public, anon;
grant execute on function public.my_club_group(text) to authenticated;

-- For the WhatsApp sender, at the moment of sending. Null when the person is no longer a member, or there is no link.
create function public.club_group_link_for_send(p_identity uuid, p_side text)
returns text language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  select m.user_id into v_user from public.whatsapp_identities i join public.club_members m on m.user_id = i.user_id and m.side = p_side where i.id = p_identity;
  if v_user is null or not public.feature_on('club_whatsapp_join') then return null; end if;
  return (select invite_link from public.club_groups where id = public.club_group_assign(v_user, p_side));
end;
$$;
revoke all on function public.club_group_link_for_send(uuid, text) from public, anon, authenticated;
grant execute on function public.club_group_link_for_send(uuid, text) to service_role;

-- A free-form message to someone who wrote within the last 24 hours. The sender applies the allowlist, STOP and the window again.
create function public.club_whatsapp_in_window(p_user uuid, p_body text, p_key text, p_link_side text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_identity uuid;
begin
  select id into v_identity from public.whatsapp_identities
   where user_id = p_user and opted_out_at is null and not blocked and not unreachable and last_inbound_at > timezone('utc', now()) - interval '24 hours'
   order by last_inbound_at desc limit 1;
  if v_identity is null then return false; end if;
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
  values (v_identity, p_key, jsonb_strip_nulls(jsonb_build_object('channel', 'whatsapp', 'kind', 'text', 'body', p_body, 'serviceWindowOnly', true, 'clubGroupLink', p_link_side)), 'queued')
  on conflict (idempotency_key) do nothing;
  return true;
end;
$$;
revoke all on function public.club_whatsapp_in_window(uuid, text, text, text) from public, anon, authenticated;

create function public.admin_save_club_group(p_id uuid, p_side text, p_label text, p_link text, p_status text, p_notes text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.club_groups; v_link text := nullif(btrim(coalesce(p_link, '')), ''); v_id uuid; m record; v_told integer := 0; v_sent integer := 0;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  if p_id is not null then
    select * into g from public.club_groups where id = p_id for update;
    if g.id is null then raise exception 'group_not_found' using errcode = '22023'; end if;
    v_link := coalesce(v_link, g.invite_link);
  end if;
  if v_link is null or v_link !~ '^https://chat\.whatsapp\.com/[A-Za-z0-9_-]{10,60}$' then raise exception 'group_link_invalid' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_label, ''))) not between 2 and 80 or length(coalesce(p_notes, '')) > 500 or concat(p_label, p_notes) ~* 'whatsapp\.com'
     or p_status not in ('active', 'full', 'retired') or coalesce(g.side, p_side) not in ('import', 'export') then
    raise exception 'group_invalid' using errcode = '22023';
  end if;
  if g.id is null then
    insert into public.club_groups (side, label, invite_link, status, notes, created_by)
    values (p_side, btrim(p_label), v_link, p_status, btrim(coalesce(p_notes, '')), auth.uid()) returning id into v_id;
  else
    v_id := g.id;
    update public.club_groups set label = btrim(p_label), invite_link = v_link, status = p_status, notes = btrim(coalesce(p_notes, '')), updated_at = timezone('utc', now()) where id = v_id;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_group_saved', 'club_groups', v_id,
    jsonb_build_object('side', coalesce(g.side, p_side), 'old_status', g.status, 'status', p_status, 'link_changed', g.id is null or g.invite_link <> v_link));
  -- Members who joined before there was a link.
  if p_status = 'active' and public.feature_on('club_whatsapp_join') then
    for m in select user_id, side, joined_at from public.club_members where side = coalesce(g.side, p_side) and joined_via = 'whatsapp' and group_id is null loop
      perform public.club_group_assign(m.user_id, m.side);
      v_told := v_told + 1;
      if public.club_whatsapp_in_window(m.user_id, 'Your Ivy Club group link is ready: [group link]', 'club-group:' || m.user_id::text || ':' || m.side || ':' || extract(epoch from m.joined_at)::bigint, m.side) then
        v_sent := v_sent + 1;
        perform public.club_tell(m.user_id, m.side, 'Your group link is ready', 'Open the club page to join the WhatsApp group. We are sending it on WhatsApp too.', 'club.group:' || m.user_id::text || ':' || m.side || ':' || m.joined_at::text);
      else
        perform public.club_tell(m.user_id, m.side, 'Your group link is ready', 'Open the club page to join the WhatsApp group. It is here in the app only.', 'club.group:' || m.user_id::text || ':' || m.side || ':' || m.joined_at::text);
      end if;
    end loop;
  end if;
  return jsonb_build_object('id', v_id, 'told', v_told, 'whatsapp', v_sent);
end;
$$;
revoke all on function public.admin_save_club_group(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.admin_save_club_group(uuid, text, text, text, text, text) to authenticated;

-- The whole link, for the edit form.
create function public.admin_club_group_link(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  perform public.staff_read_record('club_group_link', p_id);
  return (select invite_link from public.club_groups where id = p_id);
end;
$$;
revoke all on function public.admin_club_group_link(uuid) from public, anon;
grant execute on function public.admin_club_group_link(uuid) to authenticated;

notify pgrst, 'reload schema';
