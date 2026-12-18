-- One read for the admin "Moderator" card (admin_super only): the mode, the outage state, the daily cap and what the
-- checker did in shadow mode as counts. No message text, no ids, no names.
-- Down: supabase/rollbacks/20261211000093_admin_moderator_overview.down.sql
create or replace function public.admin_moderator_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'mode', public.moderator_configured_mode(),
    'effective_mode', public.moderator_effective_mode(),
    'since', (select value->>'since' from public.app_settings where key = 'moderator.state'),
    'outage_reason', (select value->>'reason' from public.app_settings where key = 'moderator.state'),
    'cap', public.admin_get_moderator_cap(),
    'shadow', coalesce((
      select jsonb_agg(jsonb_build_object('state', s.state, 'model_action', s.model_action, 'sender_role', s.sender_role, 'count', s.n)
                       order by s.state, s.model_action, s.sender_role)
        from (
          select r.state, coalesce(r.model_action, 'none') as model_action, r.sender_role, count(*)::int as n
            from public.moderation_reviews r
           where r.mode_at_send = 'shadow'
           group by 1, 2, 3
        ) s
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_moderator_overview() from public, anon;
grant execute on function public.admin_moderator_overview() to authenticated;
