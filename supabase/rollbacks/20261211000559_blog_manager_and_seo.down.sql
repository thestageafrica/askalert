-- Undoes 20261211000559_blog_manager_and_seo.sql. Saved SEO words and old post addresses are lost.

drop function public.blog_list(text, integer, text);

CREATE OR REPLACE FUNCTION public.post_card(p posts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('slug', p.slug, 'title', p.title, 'excerpt', p.excerpt, 'category', p.category, 'cover', p.cover, 'cover_alt', p.cover_alt, 'minutes', p.minutes, 'featured', p.featured, 'published_at', p.published_at);
$function$;

CREATE OR REPLACE FUNCTION public.post_full(p posts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.post_card(p) || jsonb_build_object('body', p.body, 'tags', to_jsonb(p.tags), 'byline', p.byline, 'seo_title', p.seo_title, 'seo_description', p.seo_description, 'share_image', p.share_image, 'updated_at', p.updated_at,
    'related', coalesce((select jsonb_agg(q.x) from (select public.post_card(r) as x from public.posts r where r.status = 'published' and public.post_out(r) and r.id <> p.id order by (r.category = p.category) desc, r.published_at desc limit 3) q), '[]'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION public.blog_sitemap()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((select jsonb_agg(jsonb_build_object('slug', q.slug, 'updated_at', q.updated_at)) from (select p.slug, p.updated_at from public.posts p where p.status = 'published' and public.feature_on('blog_enabled') and public.post_out(p) order by p.published_at desc limit 1000) q), '[]'::jsonb);
$function$;

CREATE OR REPLACE FUNCTION public.admin_post_save(p_id uuid, p jsonb, p_auto boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_as text := public.post_desk(); v_uid uuid := auth.uid(); o public.posts; v public.posts; v_tags text[]; v_problem text; v_try integer := 0; v_base text;
begin
  if p_id is not null then
    o := public.post_mine(p_id);
    perform 1 from public.posts where id = p_id for update;
    select * into o from public.posts where id = p_id;
    if v_as = 'writer' and o.status <> 'draft' then raise exception 'post_locked' using errcode = '22023'; end if;
    if p_auto and o.status = 'published' then raise exception 'post_locked' using errcode = '22023'; end if;
    if (p ->> 'version')::integer is distinct from o.version then raise exception 'post_changed' using errcode = '22023'; end if;
  elsif (select count(*) from public.posts where author = v_uid and status = 'draft' and created_at > now() - interval '1 hour') >= public.usage_setting('blog_drafts_per_hour', 30) then raise exception 'too_many_drafts' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct t), '{}') into v_tags from (select left(lower(btrim(x)), 30) as t from jsonb_array_elements_text(coalesce(p -> 'tags', '[]')) x) q where t ~ '^[a-z0-9][a-z0-9 -]*$';
  v := o;
  v.title := btrim(regexp_replace(coalesce(p ->> 'title', ''), '\s+', ' ', 'g')); v.excerpt := btrim(regexp_replace(coalesce(p ->> 'excerpt', ''), '\s+', ' ', 'g')); v.body := replace(coalesce(p ->> 'body', ''), chr(13), '');
  v.category := coalesce(p ->> 'category', 'news'); v.tags := v_tags[1:8]; v.cover := coalesce(p ->> 'cover', ''); v.cover_alt := btrim(coalesce(p ->> 'cover_alt', '')); v.share_image := coalesce(p ->> 'share_image', '');
  v.byline := btrim(coalesce(p ->> 'byline', '')); v.seo_title := btrim(coalesce(p ->> 'seo_title', '')); v.seo_description := btrim(coalesce(p ->> 'seo_description', ''));
  if v.title = '' then v.title := 'Untitled'; end if;
  if length(v.title) > 120 or length(v.excerpt) > 300 or length(v.body) > 60000 or length(v.cover_alt) > 200 or length(v.byline) > 60 or length(v.seo_title) > 70 or length(v.seo_description) > 170 then raise exception 'text_long' using errcode = '22023'; end if;
  if v.category not in ('news', 'tips', 'vendor_stories', 'plug') then raise exception 'category_invalid' using errcode = '22023'; end if;
  if exists (select 1 from unnest(array[v.cover, v.share_image]) i where i <> '' and i !~ '^blog/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$') then raise exception 'image_not_ours' using errcode = '22023'; end if;
  v.minutes := greatest(1, round(coalesce(array_length(regexp_split_to_array(btrim(v.body), '\s+'), 1), 1) / 200.0)::integer);
  -- Only a super admin puts a post on top.
  if v_as = 'super' then v.featured := coalesce((p ->> 'featured')::boolean, false); v.pinned := coalesce((p ->> 'pinned')::boolean, false); end if;
  -- The address of a post that was ever out never changes: people have shared it.
  if o.published_at is null then
    v_base := btrim(left(regexp_replace(lower(coalesce(nullif(btrim(p ->> 'slug'), ''), v.title)), '[^a-z0-9]+', '-', 'g'), 70), '-');
    if v_base = '' or v_base in ('plug', 'preview', 'latest', 'sitemap', 'seen') then v_base := btrim('post-' || v_base, '-'); end if;
    v.slug := v_base;
    while exists (select 1 from public.posts where slug = v.slug and id is distinct from p_id) loop
      if nullif(btrim(p ->> 'slug'), '') is not null and not p_auto and p_id is not null then raise exception 'slug_taken' using errcode = '22023'; end if;
      v_try := v_try + 1; v.slug := v_base || '-' || (v_try + 1);
    end loop;
  end if;
  if o.status in ('published', 'scheduled') then
    v_problem := public.post_problem(v);
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  end if;
  if p_id is null then
    insert into public.posts (slug, title, excerpt, body, category, tags, cover, cover_alt, share_image, byline, seo_title, seo_description, minutes, featured, pinned, author)
    values (v.slug, v.title, v.excerpt, v.body, v.category, v.tags, v.cover, v.cover_alt, v.share_image, coalesce(nullif(v.byline, ''), (select split_part(btrim(display_name), ' ', 1) from public.profiles where id = v_uid), ''), v.seo_title, v.seo_description, v.minutes, coalesce(v.featured, false), coalesce(v.pinned, false), v_uid) returning * into v;
    perform public.post_audit('post_created', v.id, jsonb_build_object('title', v.title));
  else
    -- The text as it was, before this change.
    if (o.title, o.excerpt, o.body) is distinct from (v.title, v.excerpt, v.body) and (not p_auto or not exists (select 1 from public.post_revisions where post_id = p_id and saved_at > now() - make_interval(mins => public.usage_setting('blog_revision_minutes', 10)))) then
      insert into public.post_revisions (post_id, title, excerpt, body, saved_by) values (p_id, o.title, o.excerpt, o.body, v_uid);
      delete from public.post_revisions where id in (select id from public.post_revisions where post_id = p_id order by saved_at desc, id offset public.usage_setting('blog_revisions', 10));
    end if;
    update public.posts set slug = v.slug, title = v.title, excerpt = v.excerpt, body = v.body, category = v.category, tags = v.tags, cover = v.cover, cover_alt = v.cover_alt, share_image = v.share_image, byline = v.byline, seo_title = v.seo_title, seo_description = v.seo_description,
      minutes = v.minutes, featured = v.featured, pinned = v.pinned, version = version + 1, updated_at = now() where id = p_id returning * into v;
    if not p_auto then perform public.post_audit('post_saved', p_id, jsonb_build_object('title', v.title, 'status', v.status)); end if;
  end if;
  return jsonb_build_object('id', v.id, 'slug', v.slug, 'version', v.version, 'status', v.status, 'problem', public.post_problem(v));
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_post_open(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v public.posts := public.post_mine(p_id); v_as text := public.post_desk();
begin
  return (to_jsonb(v) - 'author' - 'created_at') || jsonb_build_object('can_edit', v_as = 'super' or v.status = 'draft', 'problem', public.post_problem(v),
    'revisions', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'at', r.saved_at, 'by', public.account_actor(r.saved_by)) order by r.saved_at desc) from public.post_revisions r where r.post_id = v.id), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.blog_preview(p_key text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.post_full(p) from public.post_previews k join public.posts p on p.id = k.post_id where p_key ~ '^[0-9a-f]{64}$' and k.token_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and k.expires_at > now();
$function$;

CREATE OR REPLACE FUNCTION public.admin_posts(p_status text DEFAULT NULL::text, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_as text := public.post_desk(); v_uid uuid := auth.uid();
begin
  return jsonb_build_object('on', public.feature_on('blog_enabled'), 'plug_on', public.feature_on('plug_enabled'), 'super', v_as = 'super', 'writers_publish', public.post_writers_publish(), 'limits', jsonb_build_object('autosave_seconds', public.usage_setting('blog_autosave_seconds', 4), 'preview_days', public.usage_setting('blog_preview_days', 7), 'revisions', public.usage_setting('blog_revisions', 10)),
    'counts', (select coalesce(jsonb_object_agg(c.status, c.n), '{}') from (select status, count(*) n from public.posts where v_as = 'super' or author = v_uid group by 1) c),
    'rows', coalesce((select jsonb_agg(q.x) from (select jsonb_build_object('id', p.id, 'slug', p.slug, 'title', p.title, 'category', p.category, 'byline', p.byline, 'status', p.status, 'featured', p.featured, 'pinned', p.pinned, 'updated_at', p.updated_at,
        'at', case p.status when 'published' then p.published_at when 'scheduled' then p.publish_at else p.updated_at end) as x
      from public.posts p where (v_as = 'super' or p.author = v_uid) and (p_status is null or p.status = p_status) and (p_before is null or p.updated_at < p_before) order by p.updated_at desc limit 30) q), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.blog_cleanup()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  delete from public.post_previews where expires_at < now();
  delete from public.post_views where day < (now() at time zone 'Africa/Lagos')::date - 400;
end;
$function$;

CREATE OR REPLACE FUNCTION public.blog_list(p_category text DEFAULT NULL::text, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('on', public.feature_on('blog_enabled'), 'plug', public.feature_on('plug_enabled'), 'posts', case when public.feature_on('blog_enabled') then
    coalesce((select jsonb_agg(q.x) from (select public.post_card(p) as x from public.posts p where p.status = 'published' and public.post_out(p) and (p_category is null or p.category = p_category)
      order by p.pinned desc, p.published_at desc limit 13 offset 12 * (least(greatest(coalesce(p_page, 1), 1), 50) - 1)) q), '[]'::jsonb) else '[]'::jsonb end);
$function$;

revoke all on function public.blog_list(text, integer) from public;
grant execute on function public.blog_list(text, integer) to anon, authenticated, service_role;
drop trigger posts_index_ping on public.posts;
do $$
declare f text;
begin
  foreach f in array array['post_index_ping()', 'index_ping_claim(integer)', 'index_ping_done(bigint[])', 'admin_site_seo()', 'admin_save_site_seo(jsonb)', 'public_site_frame()', 'blog_moved(text)', 'admin_posts_trash(uuid[])', 'admin_posts_untrash(uuid[])', 'admin_posts_purge(uuid[])', 'post_pick(uuid[])',
    'admin_blog_category(text, text, text, text, text[])', 'blog_category_name(text)'] loop execute format('drop function public.%s', f); end loop;
end;
$$;
drop table public.index_pings, public.site_seo, public.post_redirects;
-- Posts in the trash go to the archive, and posts of newer categories to News.
alter table public.posts drop constraint posts_trash_check, drop constraint posts_status_check, drop constraint posts_category_fkey;
update public.posts set status = 'archived' where status = 'trashed';
update public.posts set category = 'news' where category not in ('news', 'tips', 'vendor_stories', 'plug');
drop index public.posts_category_idx, public.posts_trash_idx;
alter table public.posts drop column trashed_at, drop column trashed_from, drop column trashed_by, drop column canonical, drop column noindex;
alter table public.posts add constraint posts_status_check check (status in ('draft', 'review', 'scheduled', 'published', 'archived')), add constraint posts_category_check check (category in ('news', 'tips', 'vendor_stories', 'plug'));
drop table public.blog_categories;
delete from public.feature_switches where key in ('site_seo_enabled', 'site_analytics_enabled');

notify pgrst, 'reload schema';
