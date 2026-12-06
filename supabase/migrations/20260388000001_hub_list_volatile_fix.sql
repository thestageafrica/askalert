-- conversation_list_for_me writes (syncs concierges) so it must be VOLATILE.
-- STABLE made PostgREST expose GET-only; supabase-js POSTs → 405 and empty Messages.
-- Down: supabase/rollbacks/20260388000001_hub_list_volatile_fix.down.sql

create or replace function public.conversation_list_for_me()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if auth.uid() is null and not public.is_admin() then
    return '[]'::jsonb;
  end if;

  if auth.uid() is not null then
    perform public.conversation_sync_owned_request_concierges(auth.uid());
  end if;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.sort_at desc nulls last), '[]'::jsonb)
  into v_rows
  from (
    select
      c.id,
      c.request_id,
      c.booking_id,
      c.kind,
      c.status,
      c.taken_over_at,
      c.updated_at,
      r.category_slug,
      r.request_ref,
      coalesce(
        (
          select coalesce(nullif(vp.business_name, ''), vp.display_name)
            from public.conversation_participants cp
            join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
           where cp.conversation_id = c.id and cp.role = 'vendor'
           limit 1
        ),
        case c.kind
          when 'buyer_concierge' then
            trim(both ' · ' from concat_ws(
              ' · ',
              nullif(initcap(replace(coalesce(r.category_slug, ''), '-', ' ')), ''),
              nullif(r.request_ref, '')
            ))
          when 'vendor_support' then 'AskAlert support'
          else 'Conversation'
        end
      ) as title,
      (
        select cp.vendor_profile_id
          from public.conversation_participants cp
         where cp.conversation_id = c.id and cp.role = 'vendor'
         limit 1
      ) as vendor_profile_id,
      (
        select m.body
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc nulls last, m.created_at desc
        limit 1
      ) as last_body,
      (
        select m.created_at
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc nulls last, m.created_at desc
        limit 1
      ) as last_at,
      (
        select max(m.seq)
        from public.messages m
        where m.conversation_id = c.id
      ) as max_seq,
      (
        select coalesce(max(cp.last_read_seq), 0)
        from public.conversation_participants cp
        where cp.conversation_id = c.id
          and (
            cp.user_id = auth.uid()
            or exists (
              select 1 from public.vendor_profiles vp
               where vp.id = cp.vendor_profile_id and vp.user_id = auth.uid()
            )
          )
      ) as last_read_seq,
      coalesce(
        (
          select max(m.created_at)
          from public.messages m
          where m.conversation_id = c.id
        ),
        c.updated_at,
        r.created_at
      ) as sort_at
    from public.conversations c
    left join public.requests r on r.id = c.request_id
    where public.conversation_user_is_participant(c.id)
      and (
        c.kind is distinct from 'buyer_concierge'
        or public.buyer_owns_request(c.request_id, auth.uid())
        or public.is_admin()
      )
  ) t;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.conversation_list_for_me() from public;
grant execute on function public.conversation_list_for_me() to authenticated, service_role;
