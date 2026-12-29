-- A block between two people also stops new work between them: matching, leads, lead notices on every channel, quotes and
-- counter offers, in both directions. A booking that already exists, its payments and its notices are not touched.
-- The other side is only ever given the ordinary "closed" answers.

-- The buyer of this request and this vendor: has either blocked the other?
create function public.request_people_blocked(p_request_id uuid, p_vendor_profile_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with buyer as (
    select array_remove(
             array['u:' || coalesce(r.buyer_user_id, wi.user_id)::text, 'w:' || r.whatsapp_identity_id::text]
             || array(select 'w:' || i.id::text from public.whatsapp_identities i where i.user_id = coalesce(r.buyer_user_id, wi.user_id)), null) as keys
      from public.requests r left join public.whatsapp_identities wi on wi.id = r.whatsapp_identity_id
     where r.id = p_request_id
  ), vendor as (
    select array_remove(
             array['v:' || vp.id::text, 'u:' || vp.user_id::text]
             || array(select 'w:' || l.identity_id::text from public.vendor_whatsapp_links l where l.vendor_profile_id = vp.id)
             || array(select 'w:' || i.id::text from public.whatsapp_identities i where i.user_id::text = vp.user_id::text), null) as keys
      from public.vendor_profiles vp where vp.id = p_vendor_profile_id
  )
  select exists (
    select 1 from public.chat_blocks b, buyer, vendor
     where b.lifted_at is null
       and ((b.blocker_key = any(buyer.keys) and b.blocked_key = any(vendor.keys))
         or (b.blocker_key = any(vendor.keys) and b.blocked_key = any(buyer.keys))));
$$;
revoke all on function public.request_people_blocked(uuid, uuid) from public, anon, authenticated;

-- The same, unless the two already have a booking on this request: that work goes on.
create function public.request_people_closed(p_request_id uuid, p_vendor_profile_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.request_people_blocked(p_request_id, p_vendor_profile_id)
     and not exists (select 1 from public.bookings b join public.missions m on m.id = b.mission_id
                      where m.request_id = p_request_id and b.vendor_profile_id = p_vendor_profile_id)
     and not exists (select 1 from public.inspection_bookings ib
                      where ib.request_id = p_request_id and ib.vendor_profile_id = p_vendor_profile_id);
$$;
revoke all on function public.request_people_closed(uuid, uuid) from public, anon, authenticated;

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_sig::regprocedure), chr(13), ''); i int := 1;
begin
  while i < array_length(p_pairs, 1) loop
    if position(p_pairs[i] in d) = 0 then raise exception 'patch_target_missing: % %', p_sig, i; end if;
    d := replace(d, p_pairs[i], p_pairs[i + 1]);
    i := i + 2;
  end loop;
  execute d;
end;
$$;

-- Matching never picks the pair.
select pg_temp.patch('public.request_run_matching(uuid)', array[
  $a$       and public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug)$a$,
  $a$       and public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug)
       and not public.request_people_blocked(p_request_id, vp.id)$a$]);

-- A match made before the block and not sent yet is dropped when its turn comes.
select pg_temp.patch('public.request_deliver_match_lead_pre41(uuid)', array[
  $a$  select * into v_r from public.requests where id = v_match.request_id;$a$,
  $a$  if public.request_people_blocked(v_match.request_id, v_match.vendor_profile_id) then
    delete from public.request_matches where id = v_match.id;
    delete from public.mission_candidates
     where mission_id = v_match.mission_id and vendor_profile_id = v_match.vendor_profile_id and status = 'selected';
    return jsonb_build_object('ok', false, 'reason', 'not_available');
  end if;

  select * into v_r from public.requests where id = v_match.request_id;$a$]);

select pg_temp.patch('public.create_vendor_lead(uuid,uuid,text,jsonb,uuid,uuid,timestamp with time zone)', array[
  $a$  if p_mission_id is not null then$a$,
  $a$  if p_request_id is not null and public.request_people_blocked(p_request_id, p_vendor_profile_id) then
    return jsonb_build_object('ok', false, 'reason', 'not_available');
  end if;

  if p_mission_id is not null then$a$]);

-- Staff are told why, since they are adding the vendor by hand.
select pg_temp.patch('public.admin_add_request_vendor(uuid,uuid,text)', array[
  $a$  if exists (select 1 from public.mission_candidates c$a$,
  $a$  if public.request_people_blocked(p_request_id, p_vendor_profile_id) then
    raise exception 'people_blocked' using errcode = '22023';
  end if;
  if exists (select 1 from public.mission_candidates c$a$]);

-- Leads sent before the block leave the vendor's list, and come back if the block is lifted.
select pg_temp.patch('public.vendor_list_leads_pre84()', array[
  $a$      and l.status not in ('pending_send', 'withdrawn')$a$,
  $a$      and l.status not in ('pending_send', 'withdrawn')
      and not public.request_people_closed(l.request_id, l.vendor_profile_id)$a$]);
select pg_temp.patch('public.vendor_dashboard_stats()', array[
  $a$     and l.status in ('sent', 'viewed');$a$,
  $a$     and l.status in ('sent', 'viewed')
     and not public.request_people_closed(l.request_id, l.vendor_profile_id);$a$]);
select pg_temp.patch('public.vendor_get_lead_pre38(uuid)', array[
  $a$  if v_lead.status = 'sent' then$a$,
  $a$  if public.request_people_closed(v_lead.request_id, v_lead.vendor_profile_id) then
    raise exception 'lead_not_found' using errcode = 'P0002';
  end if;

  if v_lead.status = 'sent' then$a$]);

-- No counter offer either way.
select pg_temp.patch('public.negotiation_propose_counter(uuid,uuid,integer,text,boolean)', array[
  $a$  if p_amount_minor is null or p_amount_minor <= 0 then$a$,
  $a$  if public.request_people_closed(p_request_id, p_vendor_profile_id) then
    return jsonb_build_object('ok', false, 'code', 'closed', 'reason', 'Negotiation is closed or stalled.');
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then$a$]);

-- "The request was cancelled" and "another quote was chosen" are not sent across a block.
select pg_temp.patch('public.request_cancel(uuid,uuid,text,text)', array[
  $a$       and o.vendor_user_id is not null;$a$,
  $a$       and o.vendor_user_id is not null
       and not public.request_people_blocked(p_request_id, o.vendor_profile_id);$a$]);
select pg_temp.patch('public.admin_cancel_request(uuid,text)', array[
  $a$c.status in ('contacted', 'nudged', 'responded')$a$,
  $a$c.status in ('contacted', 'nudged', 'responded')
      and not public.request_people_blocked(p_request_id, c.vendor_profile_id)$a$]);
select pg_temp.patch('public.buyer_accept_quote_as_pre109(uuid,uuid,text)', array[
  $a$     and q.status = 'withdrawn'
     and q.vendor_user_id is not null;$a$,
  $a$     and q.status = 'withdrawn'
     and q.vendor_user_id is not null
     and not public.request_people_blocked(q.request_id, q.vendor_profile_id);$a$]);

-- Every way of sending, changing or accepting a quote writes here, so the rule sits on the table.
create function public.quotes_people_block()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and not (new.status = 'accepted' and old.status is distinct from 'accepted')
     and new.amount_minor is not distinct from old.amount_minor and new.revision is not distinct from old.revision then
    return new;
  end if;
  if new.request_id is null or not public.request_people_closed(new.request_id, new.vendor_profile_id) then return new; end if;
  raise exception '%', case when tg_op = 'INSERT' then 'lead_not_open' when new.status = 'accepted' then 'quote_not_acceptable' else 'quote_not_editable' end
    using errcode = '22023';
end;
$$;
revoke all on function public.quotes_people_block() from public, anon, authenticated;
create trigger quotes_people_block before insert or update on public.quotes for each row execute function public.quotes_people_block();

-- Lead and quote notices already waiting when the block is made are not sent.
create function public.chat_blocks_stop_waiting()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.whatsapp_outbox o set status = 'skipped', error_code = 'chat_blocked', updated_at = timezone('utc', now())
    from public.vendor_leads l
   where o.status = 'queued' and o.idempotency_key = 'vendor-lead:' || l.id::text and public.request_people_closed(l.request_id, l.vendor_profile_id);
  update public.channel_outbox o set status = 'failed'
    from public.vendor_leads l
   where o.status = 'pending' and o.payload->>'kind' = 'vendor_lead_email' and o.payload->>'leadId' = l.id::text
     and public.request_people_closed(l.request_id, l.vendor_profile_id);
  update public.buyer_update_deliveries d set status = 'skipped', reason = 'chat_blocked', updated_at = timezone('utc', now())
   where d.status = 'queued' and d.milestone = 'vendor_offer' and d.payload->>'vendorProfileId' is not null
     and public.request_people_closed(d.request_id, (d.payload->>'vendorProfileId')::uuid);
  return null;
end;
$$;
revoke all on function public.chat_blocks_stop_waiting() from public, anon, authenticated;
create trigger chat_blocks_stop_waiting after insert on public.chat_blocks for each row execute function public.chat_blocks_stop_waiting();
