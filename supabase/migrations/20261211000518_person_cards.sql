-- Admin, user detail: a Buyer card and a Vendor card, from data that is already kept. Nothing new is stored.
-- Desk staff only. Read-only staff cannot open vendor files today, so they do not see the state of the documents either.
-- Down: supabase/rollbacks/20261211000518_person_cards.down.sql

create function public.admin_person_cards(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := timezone('utc', now()); p public.profiles; v public.vendor_profiles; v_docs text; v_steps jsonb;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into p from public.profiles where id = p_user_id;
  if p.id is null then return null; end if;
  perform public.staff_read_record('person_cards', p_user_id);
  select * into v from public.vendor_profiles where user_id = p_user_id limit 1;

  if v.id is not null then
    if public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
      -- The newest copy of each document decides.
      select case when count(*) = 0 then 'none' when bool_or(expires_at <= v_now) then 'expired'
                  when bool_or(expires_at <= v_now + interval '30 days') then 'expiring' else 'valid' end into v_docs
        from (select distinct on (d.kind, coalesce(d.requirement_key, ''), coalesce(d.service_ref, '')) d.expires_at from public.vendor_documents d
               where d.vendor_profile_id = v.id and d.status in ('uploaded', 'scanning', 'scan_not_configured', 'clean')
               order by d.kind, coalesce(d.requirement_key, ''), coalesce(d.service_ref, ''), d.created_at desc) newest;
    end if;
    v_steps := jsonb_build_array(
      jsonb_build_object('key', 'details', 'done', v.legal_name <> ''),
      jsonb_build_object('key', 'services', 'done', cardinality(v.category_slugs) > 0),
      jsonb_build_object('key', 'areas', 'done', cardinality(v.area_slugs) > 0),
      jsonb_build_object('key', 'hours', 'done', jsonb_array_length(case when jsonb_typeof(v.weekly_hours) = 'array' then v.weekly_hours else '[]'::jsonb end) > 0),
      jsonb_build_object('key', 'documents', 'done', exists (select 1 from public.vendor_documents d where d.vendor_profile_id = v.id and d.status in ('uploaded', 'scanning', 'scan_not_configured', 'clean'))),
      jsonb_build_object('key', 'payout', 'done', exists (select 1 from public.vendor_bank_accounts b where b.vendor_profile_id = v.id)),
      jsonb_build_object('key', 'sent', 'done', v.submitted_at is not null));
  end if;

  return jsonb_build_object(
    'buyer', jsonb_build_object(
      'name', public.admin_person_name(p.id), 'user_code', p.user_code, 'old_code', p.public_code, 'joined_at', p.created_at, 'deleted', p.deleted_at is not null,
      'email_verified', (select u.email_confirmed_at is not null from auth.users u where u.id = p.id),
      'photo_url', (select a.approved_url from public.profile_avatars a where a.user_id = p.id and a.mode = 'buyer' and a.status = 'approved' order by coalesce(a.reviewed_at, a.updated_at) desc limit 1),
      'plan', public.person_plan(p.id, 'buyer'),
      'requests', (select count(*) from public.requests r where r.buyer_user_id = p.id),
      'bookings', (select count(*) from public.bookings b where b.buyer_user_id = p.id),
      'disputes', (select count(*) from public.claims c where c.buyer_user_id = p.id),
      'suspended', exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'buyer' and r.status = 'suspended'),
      'blocked_in_chat', public.person_chat_blocks(p.id),
      'last_active_at', greatest((select u.last_sign_in_at from auth.users u where u.id = p.id), (select max(d.last_used_at) from public.account_devices d where d.user_id = p.id))),
    'vendor', case when v.id is not null then jsonb_build_object(
      'id', v.id, 'name', coalesce(nullif(btrim(v.business_name), ''), v.display_name), 'code', v.public_code, 'status', v.status, 'submitted', v.submitted_at is not null,
      'photo_url', (select a.approved_url from public.profile_avatars a where a.user_id = p.id and a.mode = 'vendor' and a.status = 'approved' order by coalesce(a.reviewed_at, a.updated_at) desc limit 1),
      'categories', coalesce((select jsonb_agg(coalesce(c.name, s) order by coalesce(c.name, s)) from unnest(v.category_slugs) s left join public.categories c on c.slug = s), '[]'::jsonb),
      'areas', coalesce((select jsonb_agg(coalesce(a.name, s) order by coalesce(a.name, s)) from unnest(v.area_slugs) s left join lateral (select x.name from public.areas x where x.slug = s limit 1) a on true), '[]'::jsonb),
      'rating', public.vendor_rating(v.id), 'steps', v_steps, 'documents', v_docs,
      'payout_last4', (select b.account_last4 from public.vendor_bank_accounts b where b.vendor_profile_id = v.id),
      'plan', public.person_plan(p.id, 'vendor'),
      'suspended', v.status::text = 'suspended' or exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'vendor' and r.status = 'suspended')) end);
end;
$$;

/** The plan somebody is on now, without making a plan row for them. Null means the free plan. */
create function public.person_plan(p_user_id uuid, p_mode text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', pl.name, 'ends_at', s.ends_at)
    from public.subscriptions s join public.plans pl on pl.id = s.plan_id
   where s.user_id = p_user_id and s.mode = p_mode and s.status = 'active' and pl.ladder_rank > 0 and (s.ends_at is null or s.ends_at > timezone('utc', now()))
   order by s.starts_at desc limit 1;
$$;

/** How many people have this person blocked in chat now, on any of their sides. */
create function public.person_chat_blocks(p_user_id uuid)
returns integer language sql stable security definer set search_path = public as $$
  select count(distinct b.blocker_key)::integer from public.chat_blocks b
   where b.lifted_at is null and b.blocked_key in (
     select 'u:' || p_user_id::text union all select 'v:' || v.id::text from public.vendor_profiles v where v.user_id = p_user_id
     union all select 'w:' || w.id::text from public.whatsapp_identities w where w.user_id = p_user_id);
$$;
revoke all on function public.person_plan(uuid, text), public.person_chat_blocks(uuid) from public, anon, authenticated;
revoke all on function public.admin_person_cards(uuid) from public, anon;
grant execute on function public.admin_person_cards(uuid) to authenticated;
notify pgrst, 'reload schema';
