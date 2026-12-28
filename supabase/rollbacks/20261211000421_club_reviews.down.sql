-- Down for 20261211000421_club_reviews.sql
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.admin_club_claims(uuid,text,integer)', $x$'details', details, 'status', status, 'images', public.club_images_json('claim', id, true), 'created_at', created_at)$x$, $x$'details', details, 'status', status)$x$),
    ('public.club_tracking(uuid)', $x$  return jsonb_build_object('review', (select jsonb_build_object('id', id, 'rating', rating, 'text', body, 'images', public.club_images_json('review', id, true)) from public.club_reviews where order_id = o.id), 'delivery_from',$x$, $x$  return jsonb_build_object('delivery_from',$x$),
    ('public.club_tracking(uuid)', $x$jsonb_build_object('id', id, 'kind', kind, 'status', status, 'images', public.club_images_json('claim', id, true)) from$x$, $x$jsonb_build_object('kind', kind, 'status', status) from$x$),
    ('public.club_open_claim(uuid,text,text)', $x$  if p_kind is null or p_kind not in ('damaged', 'missing', 'wrong') or length(btrim(coalesce(p_details, ''))) not between 10 and 1000 then
    raise exception 'claim_invalid' using errcode = '22023';
  end if;
  insert into public.club_claims (order_id, kind, details) values (p_order, p_kind, btrim(p_details)) on conflict (order_id) do nothing;
  return jsonb_build_object('ok', true, 'claim_id', (select id from public.club_claims where order_id = p_order));$x$, $x$  insert into public.club_claims (order_id, kind, details) values (p_order, p_kind, btrim(p_details)) on conflict (order_id) do nothing;
  return jsonb_build_object('ok', true);$x$),
    ('public.club_open_claim(uuid,text,text)', $x$make_interval(hours => public.usage_setting('club_claim_hours', 48))$x$, $x$interval '48 hours'$x$),
    ('public.club_image_visible(club_images)', $x$    when 'review' then exists (select 1 from public.club_reviews r join public.club_products p on p.id = r.product_id where r.id = i.owner_id and r.hidden_at is null and p.published)
    else false end;$x$, $x$    else false end;$x$),
    ('public.club_image_owner(text,uuid)', $x$    when 'review' then public.club_visible(auth.uid()) and exists (select 1 from public.club_reviews where id = p_owner and user_id = auth.uid() and hidden_at is null)
    else false end;$x$, $x$    else false end;$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(replace(c.was, chr(13), '') in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, replace(c.was, chr(13), ''), replace(c.becomes, chr(13), ''));
  end loop;
end $do$;
drop function if exists public.admin_club_reviews(uuid, boolean, text);
drop function if exists public.club_product_reviews(uuid);
drop function if exists public.club_save_review(uuid, integer, text);
update public.club_images set removed_at = timezone('utc', now()) where owner_kind = 'review' and removed_at is null;
drop table if exists public.club_reviews;
delete from public.price_settings where key in ('club_review_chars', 'club_review_days', 'club_claim_hours');

notify pgrst, 'reload schema';
