-- Down for 20261211000419_club_images_requests.sql. Files already in the store stay there.
drop function if exists public.club_my_requests();
drop function if exists public.club_request_product(text, text, integer, integer, text);
create or replace function public.club_request_product(p_name text, p_details text, p_quantity integer, p_budget_minor integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  if (select count(*) from public.club_product_requests where user_id = v_uid and created_at > timezone('utc', now()) - interval '1 day') >= 5 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  insert into public.club_product_requests (user_id, name, details, quantity, budget_minor)
  values (v_uid, btrim(p_name), btrim(coalesce(p_details, '')), p_quantity, p_budget_minor);
  perform public.club_tell(v_uid, 'import', 'Request received', 'We will look at it and update its status here.', null);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_request_product(text, text, integer, integer) from public, anon;
grant execute on function public.club_request_product(text, text, integer, integer) to authenticated, service_role;

create or replace function public.admin_club_requests(p_id uuid default null, p_status text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  if p_id is not null then
    perform public.club_staff(array['admin_super', 'admin_operations']);
    update public.club_product_requests set status = p_status where id = p_id;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'club_request_status', 'club_product_requests', p_id, jsonb_build_object('status', p_status));
  end if;
  perform public.staff_read_record('club_product_requests', null);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'details', details, 'quantity', quantity,
      'status', status, 'created_at', created_at) order by created_at desc)
    from (select * from public.club_product_requests order by created_at desc limit 200) r), '[]'::jsonb);
end;
$$;

do $do$
declare v_def text := replace(pg_get_functiondef('public.record_photo_thumb(uuid,text)'::regprocedure), chr(13), ''); v_new text;
begin
  v_new := regexp_replace(v_def, '  update public\.club_images set thumb_path = p_path.*?if found then return true; end if;\n(?=  update public\.message_media)', '');
  if v_new = v_def then raise exception 'record_photo_thumb did not match'; end if;
  execute v_new;
end $do$;
alter table public.club_product_requests drop column if exists link_url;
drop function if exists public.club_link_domain(text);
drop policy if exists club_media_insert on storage.objects;
drop policy if exists club_media_select on storage.objects;
drop function if exists public.service_mark_club_images_purged(uuid[]);
drop function if exists public.service_club_images_to_purge(integer);
drop function if exists public.admin_club_image_decide(uuid, text);
drop function if exists public.record_club_image_check(uuid, text, boolean, boolean);
drop function if exists public.can_view_club_file(text);
drop function if exists public.club_image_visible(public.club_images);
drop function if exists public.can_upload_club_file(text);
drop function if exists public.club_images_json(text, uuid, boolean);
drop function if exists public.admin_arrange_club_images(text, uuid, jsonb);
drop function if exists public.club_image_remove(uuid);
drop function if exists public.club_image_submit(uuid);
drop function if exists public.club_image_start(text, uuid, text);
drop function if exists public.club_image_owner(text, uuid);
drop table if exists public.club_images;
delete from public.price_settings where key in ('club_image_mb', 'club_request_images', 'club_review_images', 'club_claim_images', 'club_product_images', 'club_images_per_hour', 'club_requests_per_day');

notify pgrst, 'reload schema';
