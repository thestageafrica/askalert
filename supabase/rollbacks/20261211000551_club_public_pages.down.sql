-- Rolls back 551. Switch the four parts off first, and roll the web app back: the public pages and the buyer section stop answering. Who asked to be told about Export is lost.
drop policy club_media_public_select on storage.objects;
CREATE OR REPLACE FUNCTION public.club_clean_details(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare v jsonb := '{}'::jsonb; k text; n integer; t text; a jsonb;
begin
  if p is null then return v; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'details_invalid' using errcode = '22023'; end if;
  for k, n in select * from (values ('about', 6000), ('supplier_country', 60), ('hub_address', 300), ('pickup_hours', 200), ('if_not_filled', 1000), ('if_damaged', 1000)) x(a, b) loop
    t := btrim(coalesce(p ->> k, ''));
    if length(t) > n then raise exception 'details_too_long: %', k using errcode = '22023'; end if;
    if t <> '' then v := v || jsonb_build_object(k, t); end if;
  end loop;
  if jsonb_typeof(p -> 'specs') = 'array' then
    select jsonb_agg(jsonb_build_object('label', left(btrim(x ->> 'label'), 60), 'value', left(btrim(x ->> 'value'), 300)) order by o) into a
      from (select x, o from jsonb_array_elements(p -> 'specs') with ordinality y(x, o) where btrim(coalesce(x ->> 'label', '')) <> '' and btrim(coalesce(x ->> 'value', '')) <> '' order by o limit 30) z;
    if a is not null then v := v || jsonb_build_object('specs', a); end if;
  end if;
  if jsonb_typeof(p -> 'checks') = 'array' then
    select jsonb_agg(left(btrim(x), 200) order by o) into a from (select x, o from jsonb_array_elements_text(p -> 'checks') with ordinality y(x, o) where btrim(x) <> '' order by o limit 15) z;
    if a is not null then v := v || jsonb_build_object('checks', a); end if;
  end if;
  if jsonb_typeof(p -> 'faq') = 'array' then
    select jsonb_agg(jsonb_build_object('q', left(btrim(x ->> 'q'), 200), 'a', left(btrim(x ->> 'a'), 1000)) order by o) into a
      from (select x, o from jsonb_array_elements(p -> 'faq') with ordinality y(x, o) where btrim(coalesce(x ->> 'q', '')) <> '' and btrim(coalesce(x ->> 'a', '')) <> '' order by o limit 15) z;
    if a is not null then v := v || jsonb_build_object('faq', a); end if;
  end if;
  if jsonb_typeof(p -> 'expected') = 'object' then
    select jsonb_object_agg(key, value::date) into a from jsonb_each_text(p -> 'expected') where public.club_milestone_rank(key) is not null and btrim(coalesce(value, '')) <> '';
    if a is not null then v := v || jsonb_build_object('expected', a); end if;
  end if;
  if not public.club_wording_ok(v::text) then raise exception 'wording_refused' using errcode = '22023'; end if;
  return v;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'details_invalid' using errcode = '22023';
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_item(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.club_batches; p public.club_products; v_uid uuid;
begin
  select * into b from public.club_batches where id = p_id;
  select * into p from public.club_products where id = coalesce(b.product_id, p_id);
  v_uid := public.club_caller(coalesce(p.side, 'import'));
  if b.id is null then
    select x.* into b from public.club_batches x where x.product_id = p.id and not x.hidden and x.state in ('INTEREST', 'GATE_READY', 'PAYMENT_OPEN') order by x.created_at desc limit 1;
  end if;
  if p.id is null or not public.club_can_see(p, b, v_uid) then raise exception 'item_not_found' using errcode = '22023'; end if;
  return public.club_item_json(p, b, v_uid);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_leave(p_side text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := public.club_caller(p_side); m public.club_members; v_in_group boolean; v_id uuid := gen_random_uuid(); v_text text;
begin
  perform pg_advisory_xact_lock(hashtext('club_join:' || v_uid::text || p_side));
  delete from public.club_members where user_id = v_uid and side = p_side returning * into m;
  if m.user_id is null then return jsonb_build_object('ok', true, 'in_group', false); end if;
  v_in_group := m.group_id is not null;
  update public.club_join_codes set status = 'cancelled' where user_id = v_uid and side = p_side and status = 'pending';
  delete from public.club_wishes w using public.club_products p where p.id = w.product_id and w.user_id = v_uid and p.side = p_side;
  if p_side = 'import' then
    delete from public.club_watchers where user_id = v_uid;
    update public.club_interest i set status = 'withdrawn', updated_at = timezone('utc', now())
     where i.user_id = v_uid and i.status = 'active' and not exists (select 1 from public.club_orders o where o.batch_id = i.batch_id and o.user_id = v_uid and o.status in ('paid', 'reserved'));
  end if;
  if v_in_group then
    insert into public.club_departures (id, user_id, side, group_id) values (v_id, v_uid, p_side, m.group_id);
  end if;
  v_text := 'You have left Ivy Club.' || case when v_in_group then ' Please leave the WhatsApp group too: we cannot do that for you.' else '' end;
  perform public.club_tell(v_uid, p_side, 'You have left Ivy Club', v_text, 'club.left:' || v_id::text);
  if v_in_group then perform public.club_whatsapp_in_window(v_uid, v_text, 'club-left:' || v_id::text); end if;
  return jsonb_build_object('ok', true, 'in_group', v_in_group);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_wish(p_product uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p public.club_products; v_uid uuid;
begin
  select * into p from public.club_products where id = p_product;
  v_uid := public.club_caller(coalesce(p.side, 'import'));
  if coalesce(p_on, false) then
    if p.id is null or not public.club_can_see(p, null, v_uid) then raise exception 'item_not_found' using errcode = '22023'; end if;
    insert into public.club_wishes (user_id, product_id) values (v_uid, p.id) on conflict do nothing;
  else
    delete from public.club_wishes where user_id = v_uid and product_id = p_product;
  end if;
  return jsonb_build_object('ok', true, 'wished', coalesce(p_on, false));
end;
$function$;

drop function public.club_export_showcase(integer);
drop function public.club_export_watch(boolean);
drop function public.club_item_caller(text);
drop function public.club_public(text);
drop function public.club_public_file(text);
drop function public.club_public_on(text);
drop function public.club_public_pictures(uuid,uuid);
drop function public.club_public_shows(club_products,club_batches);
drop function public.club_showcase_on();
drop table public.club_export_watchers;
delete from public.feature_switches where key in ('buyer_home_export_section', 'public_export_page', 'public_import_page', 'public_home_export_import_sections');
