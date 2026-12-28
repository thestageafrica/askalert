-- Ivy Club reviews by members who collected an order, with pictures and staff moderation, and pictures on a claim.
-- Down: supabase/rollbacks/20261211000421_club_reviews.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads) values
  ('club_review_chars', 1000, 100, 4000, 'club', 'count', 'Longest member review, in letters', true),
  ('club_review_days', 90, 1, 730, 'club', 'days', 'A member can review an order for this long after collecting it', false),
  ('club_claim_hours', 48, 1, 720, 'club', 'hours', 'A member can open a claim for this long after collecting', true)
on conflict (key) do nothing;

create table public.club_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.club_orders (id),
  user_id uuid not null,
  product_id uuid not null references public.club_products (id),
  batch_id uuid not null references public.club_batches (id),
  rating integer not null check (rating between 1 and 5),
  -- Contact details are hidden before it is stored.
  body text not null default '' check (length(body) <= 4000),
  hidden_at timestamptz,
  hidden_by uuid,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
create index club_reviews_product_idx on public.club_reviews (product_id, created_at desc) where hidden_at is null;
alter table public.club_reviews enable row level security;
revoke all on public.club_reviews from anon, authenticated;
grant select, insert, update, delete on public.club_reviews to service_role;
create policy club_reviews_service on public.club_reviews to service_role using (true) with check (true);

create function public.club_save_review(p_order uuid, p_rating integer, p_text text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import'); o public.club_orders; v_text text := btrim(coalesce(p_text, '')); v_clean text; v_id uuid;
begin
  select * into o from public.club_orders where id = p_order and user_id = v_uid;
  if o.id is null or o.status <> 'collected' or not exists (select 1 from public.club_pickups where order_id = o.id
       and collected_at > timezone('utc', now()) - make_interval(days => public.usage_setting('club_review_days', 90))) then
    raise exception 'review_closed' using errcode = '22023';
  end if;
  if p_rating is null or p_rating not between 1 and 5 or length(v_text) > public.usage_setting('club_review_chars', 1000) then
    raise exception 'review_invalid' using errcode = '22023';
  end if;
  v_clean := coalesce(public.mask_contact_text(v_text), '');
  insert into public.club_reviews as r (order_id, user_id, product_id, batch_id, rating, body)
  values (o.id, v_uid, (select product_id from public.club_batches where id = o.batch_id), o.batch_id, p_rating, left(v_clean, 4000))
  on conflict (order_id) do update set rating = excluded.rating, body = excluded.body, updated_at = timezone('utc', now()) returning r.id into v_id;
  return jsonb_build_object('ok', true, 'review_id', v_id, 'filtered', v_clean <> v_text);
end;
$$;
revoke all on function public.club_save_review(uuid, integer, text) from public, anon;
grant execute on function public.club_save_review(uuid, integer, text) to authenticated;

-- Reviews of one product. No member is named. The writer also sees their own hidden one, as being checked.
create function public.club_product_reviews(p_product uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import'); p public.club_products;
begin
  select * into p from public.club_products where id = p_product;
  if p.id is null or p.side <> 'import' or not public.club_can_see(p, null, v_uid) then raise exception 'item_not_found' using errcode = '22023'; end if;
  return (select jsonb_build_object('count', count(*) filter (where hidden_at is null),
      'average_tenths', round(avg(rating) filter (where hidden_at is null) * 10)::integer,
      'reviews', coalesce(jsonb_agg(jsonb_build_object('id', id, 'batch_id', batch_id, 'rating', rating, 'text', body, 'at', created_at, 'mine', user_id = v_uid, 'being_checked', hidden_at is not null,
         'images', public.club_images_json('review', id, user_id = v_uid)) order by created_at desc) filter (where n <= 50), '[]'::jsonb))
    from (select r.*, row_number() over (order by created_at desc) as n from public.club_reviews r where r.product_id = p.id and (r.hidden_at is null or r.user_id = v_uid)) x);
end;
$$;
revoke all on function public.club_product_reviews(uuid) from public, anon;
grant execute on function public.club_product_reviews(uuid) to authenticated;

create function public.admin_club_reviews(p_id uuid default null, p_hide boolean default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  if p_id is not null then
    perform public.club_staff(array['admin_super', 'admin_operations']);
    if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
    update public.club_reviews set hidden_at = case when p_hide then timezone('utc', now()) end, hidden_by = case when p_hide then auth.uid() end where id = p_id;
    if not found then raise exception 'review_not_found' using errcode = '22023'; end if;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, case when p_hide then 'club_review_hidden' else 'club_review_shown' end, 'club_reviews', p_id, jsonb_build_object('reason', left(btrim(p_reason), 200)));
  end if;
  perform public.staff_read_record('club_reviews', null);
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'product', p.name, 'rating', r.rating, 'text', r.body, 'hidden', r.hidden_at is not null, 'at', r.created_at,
      'images', public.club_images_json('review', r.id, true)) order by r.created_at desc)
    from (select * from public.club_reviews order by created_at desc limit 200) r join public.club_products p on p.id = r.product_id), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_club_reviews(uuid, boolean, text) from public, anon;
grant execute on function public.admin_club_reviews(uuid, boolean, text) to authenticated;

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    -- A review belongs to its writer; its pictures open for members once they are checked and the review is shown.
    ('public.club_image_owner(text,uuid)', $x$    else false end;$x$,
      $x$    when 'review' then public.club_visible(auth.uid()) and exists (select 1 from public.club_reviews where id = p_owner and user_id = auth.uid() and hidden_at is null)
    else false end;$x$),
    ('public.club_image_visible(club_images)', $x$    else false end;$x$,
      $x$    when 'review' then exists (select 1 from public.club_reviews r join public.club_products p on p.id = r.product_id where r.id = i.owner_id and r.hidden_at is null and p.published)
    else false end;$x$),
    ('public.club_open_claim(uuid,text,text)', $x$interval '48 hours'$x$, $x$make_interval(hours => public.usage_setting('club_claim_hours', 48))$x$),
    ('public.club_open_claim(uuid,text,text)', $x$  insert into public.club_claims (order_id, kind, details) values (p_order, p_kind, btrim(p_details)) on conflict (order_id) do nothing;
  return jsonb_build_object('ok', true);$x$, $x$  if p_kind is null or p_kind not in ('damaged', 'missing', 'wrong') or length(btrim(coalesce(p_details, ''))) not between 10 and 1000 then
    raise exception 'claim_invalid' using errcode = '22023';
  end if;
  insert into public.club_claims (order_id, kind, details) values (p_order, p_kind, btrim(p_details)) on conflict (order_id) do nothing;
  return jsonb_build_object('ok', true, 'claim_id', (select id from public.club_claims where order_id = p_order));$x$),
    ('public.club_tracking(uuid)', $x$jsonb_build_object('kind', kind, 'status', status) from$x$,
      $x$jsonb_build_object('id', id, 'kind', kind, 'status', status, 'images', public.club_images_json('claim', id, true)) from$x$),
    ('public.club_tracking(uuid)', $x$  return jsonb_build_object('delivery_from',$x$,
      $x$  return jsonb_build_object('review', (select jsonb_build_object('id', id, 'rating', rating, 'text', body, 'images', public.club_images_json('review', id, true)) from public.club_reviews where order_id = o.id), 'delivery_from',$x$),
    ('public.admin_club_claims(uuid,text,integer)', $x$'details', details, 'status', status)$x$,
      $x$'details', details, 'status', status, 'images', public.club_images_json('claim', id, true), 'created_at', created_at)$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(replace(c.was, chr(13), '') in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, replace(c.was, chr(13), ''), replace(c.becomes, chr(13), ''));
  end loop;
end $do$;

notify pgrst, 'reload schema';
