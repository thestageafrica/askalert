-- Fix list_avatar_queue "user_id is ambiguous" (RETURNS TABLE output vars clash)
-- + avatar_queue_counts for admin nav/tab badges
-- + clearer buyer/vendor mode wording in admin alerts
-- Down: supabase/rollbacks/20261210000011_fix_list_avatar_queue_and_counts.down.sql

create or replace function public.list_avatar_queue(
  p_status text default 'needs_review',
  p_limit  integer default 50
)
returns table (
  id           uuid,
  user_id      uuid,
  mode         text,
  storage_path text,
  status       text,
  reason_code  text,
  scanned_at   timestamptz,
  created_at   timestamptz,
  display_name text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    a.id,
    a.user_id,
    a.mode,
    a.storage_path,
    a.status::text,
    a.reason_code,
    a.scanned_at,
    a.created_at,
    p.display_name
  from public.profile_avatars a
  left join public.profiles p on p.id = a.user_id
  where a.status = p_status::public.profile_avatar_status
  order by a.created_at asc
  limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

revoke all on function public.list_avatar_queue(text, integer) from public, anon;
grant execute on function public.list_avatar_queue(text, integer) to authenticated;

create or replace function public.avatar_queue_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_needs   integer := 0;
  v_scan    integer := 0;
  v_approved integer := 0;
  v_rejected integer := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select
    count(*) filter (where status = 'needs_review'),
    count(*) filter (where status = 'pending_scan'),
    count(*) filter (where status = 'approved'),
    count(*) filter (where status = 'rejected')
  into v_needs, v_scan, v_approved, v_rejected
  from public.profile_avatars;

  return jsonb_build_object(
    'needs_review', coalesce(v_needs, 0),
    'pending_scan', coalesce(v_scan, 0),
    'approved', coalesce(v_approved, 0),
    'rejected', coalesce(v_rejected, 0)
  );
end;
$$;

revoke all on function public.avatar_queue_counts() from public, anon;
grant execute on function public.avatar_queue_counts() to authenticated;

-- Clearer mode labels in new admin alerts
create or replace function public.trg_avatar_needs_review_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode_label text;
begin
  if new.status = 'needs_review'
     and (tg_op = 'INSERT' or old.status is distinct from 'needs_review') then
    v_mode_label := case new.mode
      when 'vendor' then 'Vendor mode'
      else 'Buyer mode'
    end;
    if to_regclass('public.admin_notifications') is not null then
      insert into public.admin_notifications (
        type, severity, title, body,
        entity_type, entity_id, deep_link, dedupe_key, audience
      )
      values (
        'system',
        'warn',
        'Profile photo needs review',
        v_mode_label || ' photo was flagged for manual review.',
        'profile_avatar',
        new.id::text,
        '/avatars/',
        'avatar_review:' || new.id::text,
        'all'
      )
      on conflict (dedupe_key) do nothing;
    end if;
  end if;
  return new;
end;
$$;

-- Fix already-sent alert bodies that used the wrong mode wording from stored mode.
update public.admin_notifications n
   set body = case a.mode
                when 'vendor' then 'Vendor mode photo was flagged for manual review.'
                else 'Buyer mode photo was flagged for manual review.'
              end
  from public.profile_avatars a
 where n.dedupe_key = 'avatar_review:' || a.id::text
   and n.entity_type = 'profile_avatar';
