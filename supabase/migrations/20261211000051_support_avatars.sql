-- =============================================================================
-- Support chat shows each person's profile photo: the buyer's buyer photo, the vendor's vendor
-- photo (the approved ones from the profile photo flow) and the AskAlert staff member's photo.
-- Staff photos are set by staff only; they are trusted accounts, so no moderation queue.
-- Down: supabase/rollbacks/20261211000051_support_avatars.down.sql
-- =============================================================================
alter table public.profiles
  add column if not exists staff_avatar_url text
    check (staff_avatar_url is null or (staff_avatar_url like 'https://%' and char_length(staff_avatar_url) <= 500));

create or replace function public.set_my_staff_avatar(p_url text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_url text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if v_uid is null or not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if v_url is not null and position('/avatars/admin/' || v_uid::text || '/' in v_url) = 0 then
    raise exception 'invalid_avatar_url' using errcode = '22023';
  end if;
  update public.profiles set staff_avatar_url = v_url where id = v_uid;
  return v_url;
end;
$$;
revoke all on function public.set_my_staff_avatar(text) from public, anon;
grant execute on function public.set_my_staff_avatar(text) to authenticated;

create or replace function public.my_staff_avatar()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.staff_avatar_url from public.profiles p where p.id = auth.uid() and public.is_admin();
$$;
revoke all on function public.my_staff_avatar() from public, anon;
grant execute on function public.my_staff_avatar() to authenticated;

-- Each message carries its author's photo (or null: the page shows initials or the AskAlert mark).
create or replace function public.case_json(p_kind text, p_id uuid, p_viewer text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select v || jsonb_build_object(
    'payout_frozen', coalesce((v->>'booking_id') is not null and exists (
      select 1 from public.payouts po
       where po.booking_id = (v->>'booking_id')::uuid and po.status = 'pending' and po.frozen)
      and (v->>'status') in ('open', 'under_review'), false),
    'messages', coalesce((
      select jsonb_agg(m.e || jsonb_build_object('avatar_url', av.url) order by m.ord)
        from jsonb_array_elements(v->'messages') with ordinality as m(e, ord)
        left join lateral (
          select case cm.author_role
                   when 'admin' then (select p.staff_avatar_url from public.profiles p where p.id = cm.author_user_id)
                   else (select a.approved_url from public.profile_avatars a
                          where a.user_id = cm.author_user_id and a.mode = cm.author_role
                            and a.status = 'approved' and a.approved_url is not null
                          order by a.created_at desc limit 1)
                 end as url
            from public.case_messages cm where cm.id = (m.e->>'id')::uuid
        ) av on true), '[]'::jsonb))
  from (select public.case_json_base(p_kind, p_id, p_viewer) as v) x;
$$;
revoke all on function public.case_json(text, uuid, text) from public, anon, authenticated;
