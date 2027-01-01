-- Blog manager and site SEO (H24). Nothing about money changes. New switches are off: site_seo_enabled, site_analytics_enabled.
--   * Trash: a deleted post waits 30 days (blog_trash_days) and can come back; only a super admin deletes for good, and only from Trash
--   * blog_categories: staff add, rename, order and delete them; "plug" stays, because Plug Track posts hide while Plug is off
--   * a post's address may change after it was out; the old one keeps working (post_redirects)
--   * search, page numbers, canonical and noindex for posts
--   * site_seo: titles, descriptions, share pictures, verification tags and the analytics id of the public pages
--   * index_pings: addresses to tell Bing about (IndexNow), only while staff saved a key
-- Deploy: this file first, then process-jobs, then the admin and web apps.
-- Down: supabase/rollbacks/20261211000559_blog_manager_and_seo.down.sql

insert into public.feature_switches (key, enabled, reason) values
  ('site_seo_enabled', false, 'The public pages use the titles, descriptions, share pictures and verification tags saved in Admin, Website, SEO'),
  ('site_analytics_enabled', false, 'The public pages load Google Analytics with the id saved in Admin, Website, SEO')
on conflict (key) do nothing;

-- ── Categories ───────────────────────────────────────────────────────────────

create table public.blog_categories (
  slug text primary key check (slug ~ '^[a-z0-9]+([_-][a-z0-9]+)*$' and length(slug) <= 40), name text not null check (length(name) between 2 and 40), sort_order integer not null default 0, created_at timestamptz not null default now()
);
create unique index blog_categories_name_idx on public.blog_categories (lower(name));
insert into public.blog_categories (slug, name, sort_order) values ('news', 'News', 1), ('tips', 'Tips', 2), ('vendor_stories', 'Vendor stories', 3), ('plug', 'Plug Track', 4);
alter table public.posts drop constraint posts_category_check;
alter table public.posts add constraint posts_category_fkey foreign key (category) references public.blog_categories (slug);
create index posts_category_idx on public.posts (category);

-- ── Posts ────────────────────────────────────────────────────────────────────

alter table public.posts drop constraint posts_status_check;
alter table public.posts add constraint posts_status_check check (status in ('draft', 'review', 'scheduled', 'published', 'archived', 'trashed'));
alter table public.posts add column canonical text not null default '' check (canonical = '' or canonical ~ '^https://[^\s<>"]{4,250}$'), add column noindex boolean not null default false,
  add column trashed_at timestamptz, add column trashed_from text, add column trashed_by uuid, add constraint posts_trash_check check ((status = 'trashed') = (trashed_at is not null));
create index posts_trash_idx on public.posts (trashed_at) where status = 'trashed';
create table public.post_redirects (from_slug text primary key, post_id uuid not null references public.posts (id) on delete cascade, created_at timestamptz not null default now());
create index post_redirects_post_idx on public.post_redirects (post_id);

-- ── Site SEO ─────────────────────────────────────────────────────────────────

create table public.site_seo (
  id boolean primary key default true check (id),
  title_template text not null default '%s | AskAlert' check (length(title_template) <= 60 and position('%s' in title_template) > 0),
  description text not null default '' check (length(description) <= 200),
  share_image text not null default '' check (share_image = '' or share_image ~ '^blog/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'),
  pages jsonb not null default '{}' check (jsonb_typeof(pages) = 'object'),
  google_verification text not null default '' check (google_verification ~ '^[A-Za-z0-9_=-]{0,100}$'),
  bing_verification text not null default '' check (bing_verification ~ '^[A-Za-z0-9]{0,64}$'),
  analytics_id text not null default '' check (analytics_id = '' or analytics_id ~ '^G-[A-Z0-9]{6,14}$'),
  indexnow_key text not null default '' check (indexnow_key = '' or indexnow_key ~ '^[A-Za-z0-9-]{8,128}$'),
  updated_by uuid, updated_at timestamptz not null default now()
);
insert into public.site_seo (id) values (true);
create table public.index_pings (id bigint generated always as identity primary key, path text not null, created_at timestamptz not null default now(), claimed_at timestamptz, attempts integer not null default 0);
create unique index index_pings_path_idx on public.index_pings (path) where claimed_at is null;
do $$
declare t text;
begin
  foreach t in array array['blog_categories', 'post_redirects', 'site_seo', 'index_pings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;

/* A post that came out, changed, moved or went away: its address waits to be told to Bing. Nothing is kept while there is no key. */
create function public.post_index_ping() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if (select indexnow_key = '' from public.site_seo) or not public.feature_on('blog_enabled') then return null; end if;
  if new.status = 'published' and not new.noindex then insert into public.index_pings (path) values ('/blog/' || new.slug || '/') on conflict do nothing; end if;
  if tg_op = 'UPDATE' and old.status = 'published' and (old.slug <> new.slug or new.status <> 'published') then insert into public.index_pings (path) values ('/blog/' || old.slug || '/') on conflict do nothing; end if;
  return null;
end;
$$;
create trigger posts_index_ping after insert or update on public.posts for each row execute function public.post_index_ping();

create function public.index_ping_claim(p_limit integer default 50) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_key text := (select indexnow_key from public.site_seo); v jsonb;
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  delete from public.index_pings where created_at < now() - interval '3 days' or attempts >= 3;
  if v_key = '' then return jsonb_build_object('key', '', 'paths', '[]'::jsonb, 'ids', '[]'::jsonb); end if;
  with due as (select id from public.index_pings where claimed_at is null or claimed_at < now() - interval '10 minutes' order by id limit least(greatest(p_limit, 1), 200) for update skip locked),
    took as (update public.index_pings i set claimed_at = now(), attempts = i.attempts + 1 from due where i.id = due.id returning i.id, i.path)
  select jsonb_build_object('key', v_key, 'paths', coalesce(jsonb_agg(distinct path), '[]'::jsonb), 'ids', coalesce(jsonb_agg(id), '[]'::jsonb)) into v from took;
  return v;
end;
$$;
create function public.index_ping_done(p_ids bigint[]) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  delete from public.index_pings where id = any (p_ids);
end;
$$;

/* Who may read the SEO page: staff who see the website settings. Who may change it: super and operations. */
create function public.admin_site_seo() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return (select to_jsonb(s) - 'id' - 'updated_by' || jsonb_build_object('can_edit', public.has_admin_role(array['admin_super', 'admin_operations']), 'is_super', public.has_admin_role(array['admin_super']),
      'on', public.feature_on('site_seo_enabled'), 'analytics_on', public.feature_on('site_analytics_enabled'), 'blog_on', public.feature_on('blog_enabled'),
      'posts', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'slug', q.slug, 'title', q.title, 'seo_title', q.seo_title, 'description', coalesce(nullif(q.seo_description, ''), q.excerpt), 'image', q.share_image <> '' or q.cover <> '', 'noindex', q.noindex) order by q.published_at desc)
        from (select * from public.posts p where p.status = 'published' and public.post_out(p) order by p.published_at desc limit 200) q), '[]'::jsonb)) from public.site_seo s);
end;
$$;

create function public.admin_save_site_seo(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare s public.site_seo; n public.site_seo; k text; f text; v_page jsonb; v_pages jsonb := '{}'; v_changed text[]; v_text text;
  v_keys text[] := array['title_template', 'description', 'share_image', 'google_verification', 'bing_verification', 'analytics_id', 'indexnow_key'];
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'seo_invalid' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p) loop if k <> all (v_keys || array['pages']) then raise exception 'seo_invalid' using errcode = '22023'; end if; end loop;
  select * into s from public.site_seo for update;
  n := s;
  foreach k in array v_keys loop
    if p ? k then
      if jsonb_typeof(p -> k) <> 'string' then raise exception 'seo_invalid' using errcode = '22023'; end if;
      n := jsonb_populate_record(n, jsonb_build_object(k, regexp_replace(btrim(p ->> k), '\s+', ' ', 'g')));
    end if;
  end loop;
  if p ? 'pages' then
    if jsonb_typeof(p -> 'pages') <> 'object' then raise exception 'seo_invalid' using errcode = '22023'; end if;
    for k, v_page in select * from jsonb_each(p -> 'pages') loop
      if k not in ('home', 'how_it_works', 'plans', 'contact', 'blog') or jsonb_typeof(v_page) <> 'object' then raise exception 'seo_invalid' using errcode = '22023'; end if;
      for f, v_text in select * from jsonb_each_text(v_page) loop
        v_text := regexp_replace(btrim(coalesce(v_text, '')), '\s+', ' ', 'g');
        if (f = 'title' and length(v_text) <= 100) or (f = 'description' and length(v_text) <= 200) or (f = 'share_image' and (v_text = '' or v_text ~ '^blog/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$')) then
          if v_text <> '' then v_pages := jsonb_set(v_pages, array[k], coalesce(v_pages -> k, '{}') || jsonb_build_object(f, v_text)); end if;
        else raise exception 'seo_invalid' using errcode = '22023'; end if;
      end loop;
    end loop;
    n.pages := v_pages;
  end if;
  if public.rich_text_problem(concat_ws(E'\n', n.title_template, n.description, n.pages::text), 'blog') is not null then raise exception 'word_not_allowed' using errcode = '22023'; end if;
  v_changed := array(select e.key from jsonb_each(to_jsonb(n)) e where e.value is distinct from (to_jsonb(s) -> e.key) order by 1);
  if cardinality(v_changed) = 0 then return jsonb_build_object('changed', false); end if;
  begin
    update public.site_seo set title_template = n.title_template, description = n.description, share_image = n.share_image, pages = n.pages, google_verification = n.google_verification, bing_verification = n.bing_verification,
      analytics_id = n.analytics_id, indexnow_key = n.indexnow_key, updated_by = auth.uid(), updated_at = now() where id;
  exception when check_violation then raise exception 'seo_invalid' using errcode = '22023';
  end;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'site_seo_changed', 'site_seo', null, jsonb_build_object('fields', to_jsonb(v_changed), 'before', to_jsonb(s) - 'updated_by' - 'updated_at' - 'id', 'after', to_jsonb(n) - 'updated_by' - 'updated_at' - 'id'));
  return jsonb_build_object('changed', true);
end;
$$;

/* What the pages made by Cloudflare need: the menu, the contact column, and the SEO words while they are on. Nothing private. The key of IndexNow is public by design. */
create function public.public_site_frame() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('menu', jsonb_build_object('blog', public.feature_on('blog_enabled'), 'import', public.club_public_on('import') and public.feature_on('public_import_page'), 'export', public.club_public_on('export') and public.feature_on('public_export_page')),
    'contact', public.public_website() -> 'contact', 'indexnow_key', s.indexnow_key,
    'analytics_id', case when public.feature_on('site_analytics_enabled') then s.analytics_id else '' end,
    'seo', case when public.feature_on('site_seo_enabled') then jsonb_build_object('title_template', s.title_template, 'description', s.description, 'share_image', s.share_image, 'pages', s.pages, 'google', s.google_verification, 'bing', s.bing_verification) end)
  from public.site_seo s;
$$;

-- ── What readers get ─────────────────────────────────────────────────────────

create function public.blog_category_name(p_slug text) returns text language sql stable security definer set search_path to 'public' as $$ select name from public.blog_categories where slug = p_slug $$;
select public.migration_patch('559', 'public.post_card(public.posts)', array[$o$'category', p.category,$o$, $n$'category', p.category, 'category_name', public.blog_category_name(p.category),$n$]);
select public.migration_patch('559', 'public.post_full(public.posts)', array[$o$'updated_at', p.updated_at,$o$, $n$'updated_at', p.updated_at, 'canonical', p.canonical, 'noindex', p.noindex,$n$]);
select public.migration_patch('559', 'public.blog_sitemap()', array[$o$where p.status = 'published' and$o$, $n$where p.status = 'published' and not p.noindex and p.canonical = '' and$n$]);

drop function public.blog_list(text, integer);
create function public.blog_list(p_category text default null, p_page integer default 1, p_query text default null) returns jsonb language sql stable security definer set search_path to 'public' as $$
  with words as (select nullif(left(btrim(regexp_replace(coalesce(p_query, ''), '[%_\\\s]+', ' ', 'g')), 60), '') as q),
  out as materialized (select p.id, p.category from public.posts p where public.feature_on('blog_enabled') and p.status = 'published' and public.post_out(p)),
  hits as materialized (select p.* from public.posts p join out o on o.id = p.id cross join words w where (p_category is null or p.category = p_category)
    and (w.q is null or p.title ilike '%' || w.q || '%' or p.excerpt ilike '%' || w.q || '%' or array_to_string(p.tags, ' ') ilike '%' || w.q || '%' or p.body ilike '%' || w.q || '%'))
  select jsonb_build_object('on', public.feature_on('blog_enabled'), 'plug', public.feature_on('plug_enabled'), 'total', (select count(*) from hits),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name) order by c.sort_order, c.name) from public.blog_categories c where exists (select 1 from out o where o.category = c.slug)), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(q.x) from (select public.post_card(p) as x from public.posts p join hits h on h.id = p.id, words w
      order by (w.q is not null and p.title ilike '%' || w.q || '%') desc, (p.pinned and w.q is null) desc, p.published_at desc limit 13 offset 12 * (least(greatest(coalesce(p_page, 1), 1), 50) - 1)) q), '[]'::jsonb));
$$;

/* Where a post lives now, for an address it used to have. */
create function public.blog_moved(p_slug text) returns text language sql stable security definer set search_path to 'public' as $$
  select p.slug from public.post_redirects r join public.posts p on p.id = r.post_id where r.from_slug = left(p_slug, 80) and public.feature_on('blog_enabled') and p.status = 'published' and public.post_out(p);
$$;

-- ── The desk ─────────────────────────────────────────────────────────────────

select public.migration_patch('559', 'public.admin_post_save(uuid,jsonb,boolean)', array[
  $o$    if v_as = 'writer' and o.status <> 'draft' then$o$, $n$    if o.status = 'trashed' or (v_as = 'writer' and o.status <> 'draft') then$n$,
  $o$  if v.title = '' then v.title := 'Untitled'; end if;$o$,
  $n$  v.canonical := btrim(coalesce(p ->> 'canonical', '')); v.noindex := coalesce((p ->> 'noindex')::boolean, false);
  if v.canonical <> '' and v.canonical !~ '^https://[^\s<>"]{4,250}$' then raise exception 'canonical_invalid' using errcode = '22023'; end if;
  if v.title = '' then v.title := 'Untitled'; end if;$n$,
  $o$  if v.category not in ('news', 'tips', 'vendor_stories', 'plug') then$o$, $n$  if not exists (select 1 from public.blog_categories where slug = v.category) then$n$,
  $o$  -- The address of a post that was ever out never changes: people have shared it.
  if o.published_at is null then$o$,
  $n$  -- People have shared the address of a post that was out: only a super admin changes it, and the old one leads to the new one.
  if o.published_at is null or (v_as = 'super' and not p_auto and coalesce(nullif(btrim(p ->> 'slug'), ''), o.slug) <> o.slug) then$n$,
  $o$    while exists (select 1 from public.posts where slug = v.slug and id is distinct from p_id) loop$o$,
  $n$    while exists (select 1 from public.posts where slug = v.slug and id is distinct from p_id) or exists (select 1 from public.post_redirects where from_slug = v.slug and post_id is distinct from p_id) loop$n$,
  $o$seo_title, seo_description, minutes, featured, pinned, author)$o$, $n$seo_title, seo_description, canonical, noindex, minutes, featured, pinned, author)$n$,
  $o$v.seo_title, v.seo_description, v.minutes, coalesce(v.featured, false)$o$, $n$v.seo_title, v.seo_description, v.canonical, v.noindex, v.minutes, coalesce(v.featured, false)$n$,
  $o$seo_description = v.seo_description,$o$, $n$seo_description = v.seo_description, canonical = v.canonical, noindex = v.noindex,$n$,
  $o$    if not p_auto then perform public.post_audit('post_saved'$o$,
  $n$    if o.published_at is not null and o.slug <> v.slug then
      delete from public.post_redirects where from_slug = v.slug;
      insert into public.post_redirects (from_slug, post_id) values (o.slug, p_id) on conflict (from_slug) do update set post_id = excluded.post_id, created_at = now();
      perform public.post_audit('post_moved', p_id, jsonb_build_object('title', v.title, 'from', o.slug, 'to', v.slug));
    end if;
    if not p_auto then perform public.post_audit('post_saved'$n$]);

select public.migration_patch('559', 'public.admin_posts(text,timestamptz)', array[
  $o$'writers_publish', public.post_writers_publish(),$o$,
  $n$'writers_publish', public.post_writers_publish(), 'trash_days', public.usage_setting('blog_trash_days', 30),
    'categories', (select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'posts', (select count(*) from public.posts p where p.category = c.slug)) order by c.sort_order, c.name) from public.blog_categories c),$n$,
  $o$'pinned', p.pinned, 'updated_at', p.updated_at,$o$, $n$'pinned', p.pinned, 'updated_at', p.updated_at, 'can_delete', v_as = 'super' or (p.status in ('draft', 'archived') and p.published_at is null), 'trashed_at', p.trashed_at,$n$,
  $o$(p_status is null or p.status = p_status)$o$, $n$(p.status = p_status or (p_status is null and p.status <> 'trashed'))$n$]);

select public.migration_patch('559', 'public.admin_post_open(uuid)', array[$o$v_as = 'super' or v.status = 'draft'$o$, $n$v.status <> 'trashed' and (v_as = 'super' or v.status = 'draft')$n$]);
select public.migration_patch('559', 'public.blog_preview(text)', array[$o$where p_key ~$o$, $n$where p.status <> 'trashed' and p_key ~$n$]);

/* The posts of one action, locked. A writer only ever reaches their own. */
create function public.post_pick(p_ids uuid[]) returns setof public.posts language plpgsql security definer set search_path to 'public' as $$
declare v_as text := public.post_desk(); n integer := (select count(distinct x) from unnest(p_ids) x);
begin
  if coalesce(n, 0) not between 1 and 100 then raise exception 'posts_invalid' using errcode = '22023'; end if;
  if (select count(*) from public.posts p where p.id = any (p_ids) and (v_as = 'super' or p.author = auth.uid())) <> n then raise exception 'post_unknown' using errcode = '22023'; end if;
  return query select * from public.posts p where p.id = any (p_ids) order by p.id for update;
end;
$$;

create function public.admin_posts_trash(p_ids uuid[]) returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_as text := public.post_desk(); v public.posts; n integer := 0;
begin
  for v in select * from public.post_pick(p_ids) loop
    continue when v.status = 'trashed';
    if v_as <> 'super' and (v.status not in ('draft', 'archived') or v.published_at is not null) then raise exception 'not_authorised' using errcode = '42501'; end if;
    update public.posts set status = 'trashed', trashed_at = now(), trashed_from = v.status, trashed_by = auth.uid(), publish_at = null, version = version + 1, updated_at = now() where id = v.id;
    perform public.post_audit('post_trashed', v.id, jsonb_build_object('title', v.title, 'from', v.status));
    n := n + 1;
  end loop;
  return n;
end;
$$;

/* A post comes back as it was. One that had a time comes back as a draft, because the time may have passed. */
create function public.admin_posts_untrash(p_ids uuid[]) returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_as text := public.post_desk(); v public.posts; n integer := 0; v_to text;
begin
  for v in select * from public.post_pick(p_ids) loop
    continue when v.status <> 'trashed';
    v_to := case when v.trashed_from = 'published' and v_as = 'super' then 'published' when v.trashed_from = 'archived' then 'archived' else 'draft' end;
    update public.posts set status = v_to, trashed_at = null, trashed_from = null, trashed_by = null, version = version + 1, updated_at = now() where id = v.id;
    perform public.post_audit('post_untrashed', v.id, jsonb_build_object('title', v.title, 'to', v_to));
    n := n + 1;
  end loop;
  return n;
end;
$$;

create function public.admin_posts_purge(p_ids uuid[]) returns integer language plpgsql security definer set search_path to 'public' as $$
declare v public.posts; n integer := 0;
begin
  if public.post_desk() <> 'super' then raise exception 'not_authorised' using errcode = '42501'; end if;
  for v in select * from public.post_pick(p_ids) loop
    if v.status <> 'trashed' then raise exception 'not_in_trash' using errcode = '22023'; end if;
    perform public.post_audit('post_deleted', v.id, jsonb_build_object('title', v.title, 'slug', v.slug));
    delete from public.posts where id = v.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

select public.migration_patch('559', 'public.blog_cleanup()', array[
  $o$  delete from public.post_previews where expires_at < now();$o$,
  $n$  insert into public.audit_log (actor, action, table_name, record_id, payload) select 'system', 'post_deleted', 'posts', p.id, jsonb_build_object('title', p.title, 'slug', p.slug, 'reason', 'trash time over')
    from public.posts p where p.status = 'trashed' and p.trashed_at < now() - make_interval(days => public.usage_setting('blog_trash_days', 30));
  delete from public.posts where status = 'trashed' and trashed_at < now() - make_interval(days => public.usage_setting('blog_trash_days', 30));
  delete from public.post_previews where expires_at < now();$n$]);

create function public.admin_blog_category(p_action text, p_slug text default null, p_name text default null, p_to text default null, p_order text[] default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_slug text; n integer := 0; v_old text;
begin
  if public.post_desk() <> 'super' then raise exception 'not_authorised' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('blog_categories'));
  if p_action in ('add', 'rename') then
    if length(v_name) not between 2 and 40 or v_name ~ '[<>{}\[\]*]' then raise exception 'category_name_invalid' using errcode = '22023'; end if;
    if public.rich_text_problem(v_name, 'blog') is not null then raise exception 'word_not_allowed' using errcode = '22023'; end if;
    if exists (select 1 from public.blog_categories where lower(name) = lower(v_name) and slug is distinct from p_slug) then raise exception 'category_taken' using errcode = '22023'; end if;
  end if;
  if p_action <> 'add' and p_action <> 'order' then
    select name into v_old from public.blog_categories where slug = p_slug for update;
    if v_old is null then raise exception 'category_invalid' using errcode = '22023'; end if;
  end if;
  if p_action = 'add' then
    if (select count(*) from public.blog_categories) >= 20 then raise exception 'too_many_categories' using errcode = '22023'; end if;
    v_slug := btrim(left(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), 40), '-');
    if v_slug = '' then raise exception 'category_name_invalid' using errcode = '22023'; end if;
    if exists (select 1 from public.blog_categories where slug = v_slug) then raise exception 'category_taken' using errcode = '22023'; end if;
    insert into public.blog_categories (slug, name, sort_order) values (v_slug, v_name, (select coalesce(max(sort_order), 0) + 1 from public.blog_categories));
  elsif p_action = 'rename' then
    update public.blog_categories set name = v_name where slug = p_slug;
  elsif p_action = 'order' then
    if (select array_agg(x order by x) from unnest(p_order) x) is distinct from (select array_agg(slug order by slug) from public.blog_categories) then raise exception 'category_invalid' using errcode = '22023'; end if;
    update public.blog_categories c set sort_order = o.at from unnest(p_order) with ordinality o (slug, at) where o.slug = c.slug;
  elsif p_action = 'delete' then
    if p_slug = 'plug' then raise exception 'category_needed' using errcode = '22023'; end if;
    if exists (select 1 from public.posts where category = p_slug) then
      if p_to is null or p_to = p_slug or not exists (select 1 from public.blog_categories where slug = p_to) then raise exception 'category_in_use' using errcode = '22023'; end if;
      update public.posts set category = p_to, version = version + 1 where category = p_slug;
      get diagnostics n = row_count;
    end if;
    delete from public.blog_categories where slug = p_slug;
  else raise exception 'category_invalid' using errcode = '22023';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'blog_category_' || p_action, 'blog_categories', null, jsonb_build_object('name', coalesce(nullif(v_name, ''), v_old), 'was', v_old, 'moved', n, 'to', p_to, 'order', p_order));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['post_index_ping()', 'index_ping_claim(integer)', 'index_ping_done(bigint[])', 'blog_category_name(text)', 'post_pick(uuid[])'] loop execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
  foreach f in array array['admin_site_seo()', 'admin_save_site_seo(jsonb)', 'admin_posts_trash(uuid[])', 'admin_posts_untrash(uuid[])', 'admin_posts_purge(uuid[])', 'admin_blog_category(text, text, text, text, text[])'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f); end loop;
  foreach f in array array['index_ping_claim(integer)', 'index_ping_done(bigint[])'] loop execute format('grant execute on function public.%s to service_role', f); end loop;
  foreach f in array array['blog_list(text, integer, text)', 'blog_moved(text)', 'public_site_frame()'] loop execute format('revoke all on function public.%s from public', f); execute format('grant execute on function public.%s to anon, authenticated', f); end loop;
end;
$$;

notify pgrst, 'reload schema';
