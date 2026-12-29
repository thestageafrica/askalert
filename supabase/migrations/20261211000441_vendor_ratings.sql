-- Ratings: tags, an edit window, one public vendor reply, staff hiding, and one place that works out what buyers see.
-- Nobody but the author and staff can read the table itself any more; everyone else gets the reviews through functions that leave out
-- who wrote them. Down: supabase/rollbacks/20261211000441_vendor_ratings.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads, buckets) values
  ('rating_min_count', 3, 1, 50, 'ratings', 'count', 'Ratings a vendor needs before an average is shown', false, null),
  ('rating_edit_days', 7, 0, 60, 'ratings', 'days', 'Days a buyer can change a rating', false, null),
  ('rating_text_chars', 600, 100, 1000, 'ratings', 'count', 'Longest text on one rating', false, null),
  ('reply_time_min_count', 3, 1, 50, 'ratings', 'count', 'Answers a vendor needs before a reply time is shown', false, null)
on conflict (key) do nothing;

create function public.review_tags_ok(p_tags text[])
returns boolean language sql immutable set search_path = public as $$
  select p_tags is not null and cardinality(p_tags) <= 5 and p_tags <@ array['on_time', 'good_work', 'friendly', 'fair_price', 'clean', 'clear_messages',
    'late', 'poor_work', 'untidy', 'hard_to_reach'];
$$;
revoke all on function public.review_tags_ok(text[]) from public, anon;

alter table public.reviews
  add column tags text[] not null default '{}' check (public.review_tags_ok(tags)),
  add column edited_at timestamptz,
  add column hidden_at timestamptz,
  add column hidden_by uuid,
  add column hidden_reason text check (hidden_reason is null or length(hidden_reason) between 5 and 500),
  add column checked_at timestamptz,
  add column checked_by uuid;
create index reviews_vendor_shown_idx on public.reviews (vendor_profile_id, created_at desc) where hidden_at is null;

drop policy reviews_auth_select on public.reviews;
create policy reviews_own_select on public.reviews for select to authenticated using (buyer_user_id = auth.uid() or public.is_admin());

-- What a buyer sees. Under the least number of ratings the vendor is "new": the count is given and the average is not claimed.
create function public.vendor_rating(p_vendor uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('count', count(*)::int, 'stars', round(avg(rating)::numeric, 1), 'is_new', count(*) < public.usage_setting('rating_min_count', 3),
      'average', case when count(*) >= public.usage_setting('rating_min_count', 3) then round(avg(rating)::numeric, 1) end)
    from public.reviews where vendor_profile_id = p_vendor and hidden_at is null;
$$;
revoke all on function public.vendor_rating(uuid) from public, anon, authenticated;

drop function public.buyer_submit_review(uuid, integer, text, uuid);
create function public.buyer_submit_review(p_booking_id uuid, p_rating integer, p_comment text default '', p_inspection_booking_id uuid default null, p_tags text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_booking public.bookings; v_inspection public.inspection_bookings; v_vendor uuid; v_id uuid;
  v_comment text := btrim(coalesce(p_comment, '')); v_tags text[] := coalesce(p_tags, '{}');
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'invalid_rating' using errcode = '22023'; end if;
  if not public.review_tags_ok(v_tags) then raise exception 'invalid_tags' using errcode = '22023'; end if;
  if char_length(v_comment) > public.usage_setting('rating_text_chars', 600) then raise exception 'comment_too_long' using errcode = '22023'; end if;

  if p_booking_id is not null then
    select * into v_booking from public.bookings where id = p_booking_id for update;
    if v_booking.id is null or v_booking.buyer_user_id is distinct from v_uid then raise exception 'not_authorised' using errcode = '42501'; end if;
    if v_booking.status <> 'completed' then raise exception 'booking_not_completed' using errcode = '22023'; end if;
    if exists (select 1 from public.reviews rv where rv.booking_id = p_booking_id) then raise exception 'review_exists' using errcode = '22023'; end if;
    v_vendor := v_booking.vendor_profile_id;
  elsif p_inspection_booking_id is not null then
    select * into v_inspection from public.inspection_bookings where id = p_inspection_booking_id for update;
    if v_inspection.id is null or v_inspection.buyer_user_id is distinct from v_uid then raise exception 'not_authorised' using errcode = '42501'; end if;
    if v_inspection.state not in ('COMPLETED', 'WARRANTY', 'CLOSED') then raise exception 'inspection_not_completed' using errcode = '22023'; end if;
    if exists (select 1 from public.reviews rv where rv.inspection_booking_id = p_inspection_booking_id) then raise exception 'review_exists' using errcode = '22023'; end if;
    v_vendor := v_inspection.vendor_profile_id;
  else
    raise exception 'target_required' using errcode = '22023';
  end if;

  insert into public.reviews (booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id, rating, comment, tags)
  values (p_booking_id, p_inspection_booking_id, v_uid, v_vendor, p_rating, v_comment, v_tags) returning id into v_id;
  return jsonb_build_object('review_id', v_id, 'booking_id', p_booking_id, 'inspection_booking_id', p_inspection_booking_id, 'rating', p_rating);
end;
$$;
revoke all on function public.buyer_submit_review(uuid, integer, text, uuid, text[]) from public, anon;
grant execute on function public.buyer_submit_review(uuid, integer, text, uuid, text[]) to authenticated, service_role;

create function public.buyer_edit_review(p_review_id uuid, p_rating integer, p_comment text default '', p_tags text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare rv public.reviews; v_comment text := btrim(coalesce(p_comment, ''));
begin
  select * into rv from public.reviews where id = p_review_id for update;
  if auth.uid() is null or rv.id is null or rv.buyer_user_id <> auth.uid() then raise exception 'not_authorised' using errcode = '42501'; end if;
  if rv.hidden_at is not null then raise exception 'review_hidden' using errcode = '22023'; end if;
  if timezone('utc', now()) > rv.created_at + make_interval(days => public.usage_setting('rating_edit_days', 7)::int) then raise exception 'edit_closed' using errcode = '22023'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'invalid_rating' using errcode = '22023'; end if;
  if not public.review_tags_ok(coalesce(p_tags, '{}')) then raise exception 'invalid_tags' using errcode = '22023'; end if;
  if char_length(v_comment) > public.usage_setting('rating_text_chars', 600) then raise exception 'comment_too_long' using errcode = '22023'; end if;
  update public.reviews set rating = p_rating, comment = v_comment, tags = coalesce(p_tags, '{}'), edited_at = timezone('utc', now()), checked_at = null, checked_by = null
   where id = rv.id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.buyer_edit_review(uuid, integer, text, text[]) from public, anon;
grant execute on function public.buyer_edit_review(uuid, integer, text, text[]) to authenticated;

-- The buyer's own rating of one booking, and until when it can be changed. Null when there is none.
create function public.buyer_booking_review(p_booking_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', rv.id, 'rating', rv.rating, 'comment', rv.comment, 'tags', to_jsonb(rv.tags), 'reply', rv.vendor_reply, 'hidden', rv.hidden_at is not null,
      'edit_until', case when rv.hidden_at is null and timezone('utc', now()) < rv.created_at + make_interval(days => public.usage_setting('rating_edit_days', 7)::int)
        then rv.created_at + make_interval(days => public.usage_setting('rating_edit_days', 7)::int) end)
    from public.bookings b join public.reviews rv on rv.booking_id = b.id or rv.inspection_booking_id = b.inspection_booking_id
   where b.id = p_booking_id and b.buyer_user_id = auth.uid() and rv.buyer_user_id = auth.uid()
   order by rv.created_at desc limit 1;
$$;
revoke all on function public.buyer_booking_review(uuid) from public, anon;
grant execute on function public.buyer_booking_review(uuid) to authenticated;

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels)
select 'review_reply', 'buyer', 'The vendor answered your rating', 'Open the request to read the reply.', '/app/requests/', t.channels
  from public.notification_templates t where t.event_key = 'review_received' limit 1
on conflict do nothing;

create function public.vendor_reply_review(p_review_id uuid, p_reply text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rv public.reviews; v_reply text := btrim(coalesce(p_reply, ''));
begin
  select * into rv from public.reviews where id = p_review_id for update;
  if auth.uid() is null or rv.id is null or not exists (select 1 from public.vendor_profiles vp where vp.id = rv.vendor_profile_id and vp.user_id::text = auth.uid()::text) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if rv.hidden_at is not null then raise exception 'review_hidden' using errcode = '22023'; end if;
  if rv.vendor_replied_at is not null then raise exception 'already_replied' using errcode = '22023'; end if;
  if char_length(v_reply) not between 2 and public.usage_setting('rating_text_chars', 600) then raise exception 'reply_invalid' using errcode = '22023'; end if;
  update public.reviews set vendor_reply = v_reply, vendor_replied_at = timezone('utc', now()) where id = rv.id;
  perform public.notify(rv.buyer_user_id::text, 'buyer', 'review_reply', '{}'::jsonb, null, 'review_reply:' || rv.id::text, rv.booking_id::text, null);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.vendor_reply_review(uuid, text) from public, anon;
grant execute on function public.vendor_reply_review(uuid, text) to authenticated;

-- Reviews as anyone may read them: never who wrote one, the booking or the price.
create function public.vendor_reviews_json(p_vendor uuid, p_limit integer, p_before timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'rating', r.rating, 'tags', to_jsonb(r.tags), 'comment', r.comment, 'by', 'Verified buyer',
      'reply', r.vendor_reply, 'at', r.created_at, 'edited', r.edited_at is not null) order by r.created_at desc), '[]'::jsonb)
    from (select * from public.reviews where vendor_profile_id = p_vendor and hidden_at is null and (p_before is null or created_at < p_before)
           order by created_at desc limit least(greatest(coalesce(p_limit, 10), 1), 50)) r;
$$;
revoke all on function public.vendor_reviews_json(uuid, integer, timestamptz) from public, anon, authenticated;

create function public.vendor_my_reviews(p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_vendor uuid := (select id from public.vendor_profiles where user_id::text = auth.uid()::text limit 1);
begin
  if v_vendor is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('rating', public.vendor_rating(v_vendor), 'reviews', public.vendor_reviews_json(v_vendor, 20, p_before));
end;
$$;
revoke all on function public.vendor_my_reviews(timestamptz) from public, anon;
grant execute on function public.vendor_my_reviews(timestamptz) to authenticated;

-- Staff: ratings that need a look first. A rating on a job that had a dispute is flagged and stays public until someone hides it.
create function public.admin_list_reviews(p_filter text default 'flagged')
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_filter is null or p_filter not in ('flagged', 'hidden', 'all') then raise exception 'invalid_filter' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(x.item order by x.at desc) from (
    select rv.created_at as at, jsonb_build_object('id', rv.id, 'rating', rv.rating, 'tags', to_jsonb(rv.tags), 'comment', rv.comment, 'reply', rv.vendor_reply, 'at', rv.created_at,
        'vendor', coalesce(nullif(vp.business_name, ''), vp.display_name), 'vendor_profile_id', vp.id, 'booking_id', rv.booking_id, 'disputed', d.disputed,
        'checked', rv.checked_at is not null, 'hidden', rv.hidden_at is not null, 'hidden_reason', rv.hidden_reason) as item
      from public.reviews rv join public.vendor_profiles vp on vp.id = rv.vendor_profile_id
      cross join lateral (select exists (select 1 from public.claims c where c.booking_id = rv.booking_id) as disputed) d
     where case p_filter when 'hidden' then rv.hidden_at is not null when 'flagged' then d.disputed and rv.checked_at is null and rv.hidden_at is null else true end
     order by rv.created_at desc limit 200) x), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_reviews(text) from public, anon;
grant execute on function public.admin_list_reviews(text) to authenticated;

create function public.admin_moderate_review(p_review_id uuid, p_action text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rv public.reviews; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('hide', 'show', 'keep') then raise exception 'invalid_action' using errcode = '22023'; end if;
  if p_action <> 'keep' and (v_reason is null or length(v_reason) not between 5 and 500) then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into rv from public.reviews where id = p_review_id for update;
  if rv.id is null then raise exception 'review_not_found' using errcode = '22023'; end if;
  if (p_action = 'hide') = (rv.hidden_at is not null) and p_action <> 'keep' then raise exception 'already_done' using errcode = '22023'; end if;
  update public.reviews set checked_at = timezone('utc', now()), checked_by = auth.uid(),
      hidden_at = case p_action when 'hide' then timezone('utc', now()) when 'show' then null else hidden_at end,
      hidden_by = case p_action when 'hide' then auth.uid() when 'show' then null else hidden_by end,
      hidden_reason = case p_action when 'hide' then v_reason when 'show' then null else hidden_reason end
   where id = rv.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'review_' || p_action, 'reviews', rv.id, jsonb_strip_nulls(jsonb_build_object('reason', v_reason, 'rating', rv.rating)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_moderate_review(uuid, text, text) from public, anon;
grant execute on function public.admin_moderate_review(uuid, text, text) to authenticated;

-- The two older readers leave hidden ratings out, and the WhatsApp quote list claims no average for a new vendor.
do $do$
declare v_def text;
begin
  v_def := replace(pg_get_functiondef('public.buyer_get_request_base(uuid)'::regprocedure), chr(13), '');
  if (length(v_def) - length(replace(v_def, 'where rv.vendor_profile_id = vp.id', ''))) / length('where rv.vendor_profile_id = vp.id') <> 2 then raise exception 'buyer_get_request_base did not match'; end if;
  execute replace(v_def, 'where rv.vendor_profile_id = vp.id', 'where rv.vendor_profile_id = vp.id and rv.hidden_at is null');
  v_def := replace(pg_get_functiondef('public.claim_buyer_update_deliveries(integer)'::regprocedure), chr(13), '');
  if position('select round(avg(rv.rating)::numeric, 1)' in v_def) = 0 or position('where rv.vendor_profile_id = vp.id' in v_def) = 0 then raise exception 'claim_buyer_update_deliveries did not match'; end if;
  v_def := replace(v_def, 'select round(avg(rv.rating)::numeric, 1)', $x$select case when count(*) >= public.usage_setting('rating_min_count', 3) then round(avg(rv.rating)::numeric, 1) end$x$);
  execute replace(v_def, 'where rv.vendor_profile_id = vp.id', 'where rv.vendor_profile_id = vp.id and rv.hidden_at is null');
end $do$;
