-- 542: posts for the public blog and the apps (H6), and the content writer role. Off by default.
-- A writer sees only their own posts and sends them for review. A super admin publishes. The public pages are served from a cache, so a visit does not reach this database.

insert into public.feature_switches (key, enabled, reason) values ('blog_enabled', false, 'Built off (H6)') on conflict (key) do nothing;
insert into public.app_settings (key, value) values ('blog_writers_can_publish', 'false') on conflict (key) do nothing;

-- ── The role ─────────────────────────────────────────────────────────────────
-- Called admin_content_writer so that every rule for staff (the second sign-in step, no prizes, no suspension) already covers it. No existing function lets it in.

alter table public.user_roles drop constraint user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check check (role = any (array['buyer', 'vendor', 'admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer']));
alter table public.admin_invitations drop constraint admin_invitations_role_check;
alter table public.admin_invitations add constraint admin_invitations_role_check check (role = any (array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer']));
select public.migration_patch('542', 'public.staff_invitation_create(uuid, text, text, text, text)', array[$o$'admin_support', 'admin_readonly')$o$, $n$'admin_support', 'admin_readonly', 'admin_content_writer')$n$]);
select public.migration_patch('542', 'public.staff_set_active(uuid, uuid, boolean)', array[$o$'admin_support', 'admin_readonly')$o$, $n$'admin_support', 'admin_readonly', 'admin_content_writer')$n$]);
select public.migration_patch('542', 'public.staff_set_role(uuid, uuid, text)', array[$o$'admin_support', 'admin_readonly')$o$, $n$'admin_support', 'admin_readonly', 'admin_content_writer')$n$, $o$'admin_support', 'admin_readonly'],$o$, $n$'admin_support', 'admin_readonly', 'admin_content_writer'],$n$]);
select public.migration_patch('542', 'public.staff_list(uuid)', array[$o$'admin_support', 'admin_readonly')$o$, $n$'admin_support', 'admin_readonly', 'admin_content_writer')$n$, $o$'admin_support', 'admin_readonly'],$o$, $n$'admin_support', 'admin_readonly', 'admin_content_writer'],$n$]);
select public.migration_patch('542', 'public.can_upload_content(text)', array[$o$'content_writer'$o$, $n$'admin_content_writer'$n$]);

-- ── Tables ───────────────────────────────────────────────────────────────────

create table public.posts (
  id uuid primary key default gen_random_uuid(), slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80 and slug not in ('plug', 'preview', 'latest', 'sitemap', 'seen')),
  title text not null check (length(title) between 1 and 120), excerpt text not null default '' check (length(excerpt) <= 300), body text not null default '' check (length(body) <= 60000),
  category text not null default 'news' check (category in ('news', 'tips', 'vendor_stories', 'plug')), tags text[] not null default '{}' check (cardinality(tags) <= 8),
  cover text not null default '', cover_alt text not null default '' check (length(cover_alt) <= 200), share_image text not null default '', byline text not null default '' check (length(byline) <= 60),
  seo_title text not null default '' check (length(seo_title) <= 70), seo_description text not null default '' check (length(seo_description) <= 170), minutes integer not null default 1,
  featured boolean not null default false, pinned boolean not null default false, status text not null default 'draft' check (status in ('draft', 'review', 'scheduled', 'published', 'archived')),
  publish_at timestamptz, published_at timestamptz, author uuid references auth.users (id) on delete set null, version integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index posts_public_idx on public.posts (pinned desc, published_at desc) where status = 'published';
create index posts_latest_idx on public.posts (published_at desc) where status = 'published';
create index posts_due_idx on public.posts (publish_at) where status = 'scheduled';
create index posts_desk_idx on public.posts (updated_at desc);
create table public.post_revisions (
  id uuid primary key default gen_random_uuid(), post_id uuid not null references public.posts (id) on delete cascade, title text not null, excerpt text not null, body text not null, saved_by uuid, saved_at timestamptz not null default now()
);
create index post_revisions_idx on public.post_revisions (post_id, saved_at desc);
-- Only a hash of the link's key is kept.
create table public.post_previews (token_hash text primary key, post_id uuid not null references public.posts (id) on delete cascade, expires_at timestamptz not null, made_by uuid);
create index post_previews_post_idx on public.post_previews (post_id);
create table public.post_views (post_id uuid not null references public.posts (id) on delete cascade, day date not null, views integer not null default 0, primary key (day, post_id));
-- One small value for each person: when they last opened the posts page.
create table public.blog_seen (user_id uuid primary key references auth.users (id) on delete cascade, seen_at timestamptz not null default now());
do $$
declare t text;
begin
  foreach t in array array['posts', 'post_revisions', 'post_previews', 'post_views', 'blog_seen'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;

-- ── The desk ─────────────────────────────────────────────────────────────────

create function public.post_desk() returns text language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.has_admin_role(array['admin_super']) then return 'super'; end if;
  if public.has_admin_role(array['admin_content_writer']) then return 'writer'; end if;
  raise exception 'not_authorised' using errcode = '42501';
end;
$$;
create function public.post_writers_publish() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value = 'true'::jsonb from public.app_settings where key = 'blog_writers_can_publish'), false);
$$;
-- The post, if this person may see it. A writer sees only their own.
create function public.post_mine(p_id uuid) returns public.posts language plpgsql stable security definer set search_path to 'public' as $$
declare v public.posts; v_as text := public.post_desk();
begin
  select * into v from public.posts where id = p_id;
  if v.id is null or (v_as = 'writer' and v.author is distinct from auth.uid()) then raise exception 'post_unknown' using errcode = '22023'; end if;
  return v;
end;
$$;
create function public.post_audit(p_action text, p_id uuid, p_more jsonb) returns void language sql security definer set search_path to 'public' as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, p_action, 'posts', p_id, p_more);
$$;
-- What still stops a post from going out. Null when it is ready.
create function public.post_problem(p public.posts) returns text language sql stable security definer set search_path to 'public' as $$
  select case
    when length(btrim(p.title)) < 5 then 'title_short' when length(btrim(p.excerpt)) < 20 then 'excerpt_short' when length(btrim(p.body)) < 100 then 'body_short'
    when p.cover = '' then 'cover_needed' when length(btrim(p.cover_alt)) < 3 then 'cover_alt_needed' when length(btrim(p.byline)) < 2 then 'byline_needed'
    when p.body ~ '!\[\s*\]\(' then 'picture_alt_needed'
    when not exists (select 1 from storage.objects where bucket_id = 'content-media' and name = p.cover) then 'cover_needed'
    else public.rich_text_problem(concat_ws(E'\n', p.title, p.excerpt, p.cover_alt, p.byline, p.seo_title, p.seo_description, array_to_string(p.tags, ' '), p.body), 'blog') end;
$$;

create function public.admin_posts(p_status text default null, p_before timestamptz default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_as text := public.post_desk(); v_uid uuid := auth.uid();
begin
  return jsonb_build_object('on', public.feature_on('blog_enabled'), 'plug_on', public.feature_on('plug_enabled'), 'super', v_as = 'super', 'writers_publish', public.post_writers_publish(),
    'counts', (select coalesce(jsonb_object_agg(c.status, c.n), '{}') from (select status, count(*) n from public.posts where v_as = 'super' or author = v_uid group by 1) c),
    'rows', coalesce((select jsonb_agg(q.x) from (select jsonb_build_object('id', p.id, 'slug', p.slug, 'title', p.title, 'category', p.category, 'byline', p.byline, 'status', p.status, 'featured', p.featured, 'pinned', p.pinned, 'updated_at', p.updated_at,
        'at', case p.status when 'published' then p.published_at when 'scheduled' then p.publish_at else p.updated_at end) as x
      from public.posts p where (v_as = 'super' or p.author = v_uid) and (p_status is null or p.status = p_status) and (p_before is null or p.updated_at < p_before) order by p.updated_at desc limit 30) q), '[]'::jsonb));
end;
$$;

create function public.admin_post_open(p_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v public.posts := public.post_mine(p_id); v_as text := public.post_desk();
begin
  return (to_jsonb(v) - 'author' - 'created_at') || jsonb_build_object('can_edit', v_as = 'super' or v.status = 'draft', 'problem', public.post_problem(v),
    'revisions', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'at', r.saved_at, 'by', public.account_actor(r.saved_by)) order by r.saved_at desc) from public.post_revisions r where r.post_id = v.id), '[]'::jsonb));
end;
$$;

-- p_auto: the page saves by itself while someone writes. It keeps an older copy only now and then, and never touches a post that is out.
create function public.admin_post_save(p_id uuid, p jsonb, p_auto boolean default false) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_as text := public.post_desk(); v_uid uuid := auth.uid(); o public.posts; v public.posts; v_tags text[]; v_problem text; v_try integer := 0; v_base text;
begin
  if p_id is not null then
    o := public.post_mine(p_id);
    perform 1 from public.posts where id = p_id for update;
    select * into o from public.posts where id = p_id;
    if v_as = 'writer' and o.status <> 'draft' then raise exception 'post_locked' using errcode = '22023'; end if;
    if p_auto and o.status = 'published' then raise exception 'post_locked' using errcode = '22023'; end if;
    if (p ->> 'version')::integer is distinct from o.version then raise exception 'post_changed' using errcode = '22023'; end if;
  elsif (select count(*) from public.posts where author = v_uid and status = 'draft' and created_at > now() - interval '1 hour') >= 30 then raise exception 'too_many_drafts' using errcode = '22023';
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
    if (o.title, o.excerpt, o.body) is distinct from (v.title, v.excerpt, v.body) and (not p_auto or not exists (select 1 from public.post_revisions where post_id = p_id and saved_at > now() - interval '10 minutes')) then
      insert into public.post_revisions (post_id, title, excerpt, body, saved_by) values (p_id, o.title, o.excerpt, o.body, v_uid);
      delete from public.post_revisions where id in (select id from public.post_revisions where post_id = p_id order by saved_at desc, id offset 10);
    end if;
    update public.posts set slug = v.slug, title = v.title, excerpt = v.excerpt, body = v.body, category = v.category, tags = v.tags, cover = v.cover, cover_alt = v.cover_alt, share_image = v.share_image, byline = v.byline, seo_title = v.seo_title, seo_description = v.seo_description,
      minutes = v.minutes, featured = v.featured, pinned = v.pinned, version = version + 1, updated_at = now() where id = p_id returning * into v;
    if not p_auto then perform public.post_audit('post_saved', p_id, jsonb_build_object('title', v.title, 'status', v.status)); end if;
  end if;
  return jsonb_build_object('id', v.id, 'slug', v.slug, 'version', v.version, 'status', v.status, 'problem', public.post_problem(v));
end;
$$;

create function public.admin_post_revision(p_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare r public.post_revisions;
begin
  perform public.post_desk();
  select * into r from public.post_revisions where id = p_id;
  if r.id is null then raise exception 'post_unknown' using errcode = '22023'; end if;
  perform public.post_mine(r.post_id);
  return jsonb_build_object('title', r.title, 'excerpt', r.excerpt, 'body', r.body);
end;
$$;

-- submit, back, schedule, publish, unpublish, archive, restore.
create function public.admin_post_status(p_id uuid, p_action text, p_reason text default '', p_at timestamptz default null) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_as text := public.post_desk(); v public.posts := public.post_mine(p_id); v_to text; v_problem text; v_may boolean := v_as = 'super' or public.post_writers_publish();
begin
  perform 1 from public.posts where id = p_id for update;
  select * into v from public.posts where id = p_id;
  v_to := case
    when p_action = 'submit' and v.status = 'draft' then 'review' when p_action = 'back' and v.status in ('review', 'scheduled') then 'draft'
    when p_action = 'schedule' and v.status in ('draft', 'review', 'scheduled') then 'scheduled' when p_action = 'publish' and v.status in ('draft', 'review', 'scheduled') then 'published'
    when p_action = 'unpublish' and v.status = 'published' then 'draft' when p_action = 'archive' and v.status in ('draft', 'review', 'published') then 'archived' when p_action = 'restore' and v.status = 'archived' then 'draft' end;
  if v_to is null then raise exception 'step_not_possible' using errcode = '22023'; end if;
  if p_action in ('schedule', 'publish') and not v_may then raise exception 'not_authorised' using errcode = '42501'; end if;
  -- A writer never takes down a post that is out, and never moves one a super admin has set a time for.
  if v_as = 'writer' and (p_action = 'unpublish' or v.status in ('published', 'scheduled') or (p_action = 'restore' and v.published_at is not null)) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if v.status = 'published' and length(btrim(coalesce(p_reason, ''))) not between 5 and 300 then raise exception 'note_required' using errcode = '22023'; end if;
  if v_to in ('review', 'scheduled', 'published') then
    v_problem := public.post_problem(v);
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  end if;
  if p_action = 'schedule' and (p_at is null or p_at < now() + interval '4 minutes' or p_at > now() + interval '1 year') then raise exception 'time_invalid' using errcode = '22023'; end if;
  update public.posts set status = v_to, publish_at = case when v_to = 'scheduled' then p_at end, published_at = case when v_to = 'published' then coalesce(published_at, now()) else published_at end, version = version + 1, updated_at = now() where id = p_id returning * into v;
  perform public.post_audit('post_' || p_action, p_id, jsonb_build_object('title', v.title, 'to', v_to, 'reason', btrim(coalesce(p_reason, '')), 'publish_at', v.publish_at));
  return jsonb_build_object('id', v.id, 'slug', v.slug, 'version', v.version, 'status', v.status, 'problem', null);
end;
$$;

create function public.admin_post_preview(p_id uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v public.posts := public.post_mine(p_id); v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform public.post_desk();
  -- A new link ends the older ones.
  delete from public.post_previews where post_id = v.id;
  insert into public.post_previews (token_hash, post_id, expires_at, made_by) values (encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), v.id, now() + interval '7 days', auth.uid());
  perform public.post_audit('post_preview_link', v.id, jsonb_build_object('title', v.title, 'days', 7));
  return jsonb_build_object('key', v_key, 'expires_at', now() + interval '7 days');
end;
$$;

create function public.admin_save_blog_settings(p_writers_publish boolean, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if public.post_desk() <> 'super' then raise exception 'not_authorised' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 5 and 300 then raise exception 'note_required' using errcode = '22023'; end if;
  update public.app_settings set value = to_jsonb(coalesce(p_writers_publish, false)) where key = 'blog_writers_can_publish';
  perform public.post_audit('blog_settings', null, jsonb_build_object('writers_can_publish', coalesce(p_writers_publish, false), 'reason', btrim(p_reason)));
end;
$$;

create function public.admin_top_posts() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('title', q.title, 'slug', q.slug, 'views', q.n) order by q.n desc, q.title) from (select p.title, p.slug, sum(v.views)::integer n from public.post_views v join public.posts p on p.id = v.post_id
    where v.day > (now() at time zone 'Africa/Lagos')::date - 30 and p.status = 'published' group by p.id order by 3 desc limit 5) q), '[]'::jsonb);
end;
$$;

-- ── What people read ─────────────────────────────────────────────────────────

create function public.post_card(p public.posts) returns jsonb language sql stable set search_path to 'public' as $$
  select jsonb_build_object('slug', p.slug, 'title', p.title, 'excerpt', p.excerpt, 'category', p.category, 'cover', p.cover, 'cover_alt', p.cover_alt, 'minutes', p.minutes, 'featured', p.featured, 'published_at', p.published_at);
$$;
create function public.post_out(p public.posts) returns boolean language sql stable security definer set search_path to 'public' as $$
  select p.status = 'published' and p.published_at <= now() and (p.category <> 'plug' or public.feature_on('plug_enabled'));
$$;
create function public.post_full(p public.posts) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select public.post_card(p) || jsonb_build_object('body', p.body, 'tags', to_jsonb(p.tags), 'byline', p.byline, 'seo_title', p.seo_title, 'seo_description', p.seo_description, 'share_image', p.share_image, 'updated_at', p.updated_at,
    'related', coalesce((select jsonb_agg(q.x) from (select public.post_card(r) as x from public.posts r where r.status = 'published' and public.post_out(r) and r.id <> p.id order by (r.category = p.category) desc, r.published_at desc limit 3) q), '[]'::jsonb));
$$;
create function public.blog_list(p_category text default null, p_page integer default 1) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('on', public.feature_on('blog_enabled'), 'plug', public.feature_on('plug_enabled'), 'posts', case when public.feature_on('blog_enabled') then
    coalesce((select jsonb_agg(q.x) from (select public.post_card(p) as x from public.posts p where p.status = 'published' and public.post_out(p) and (p_category is null or p.category = p_category)
      order by p.pinned desc, p.published_at desc limit 13 offset 12 * (least(greatest(coalesce(p_page, 1), 1), 50) - 1)) q), '[]'::jsonb) else '[]'::jsonb end);
$$;
create function public.blog_post(p_slug text) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select public.post_full(p) from public.posts p where p.slug = left(p_slug, 80) and public.feature_on('blog_enabled') and public.post_out(p);
$$;
create function public.blog_sitemap() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((select jsonb_agg(jsonb_build_object('slug', q.slug, 'updated_at', q.updated_at)) from (select p.slug, p.updated_at from public.posts p where p.status = 'published' and public.feature_on('blog_enabled') and public.post_out(p) order by p.published_at desc limit 1000) q), '[]'::jsonb);
$$;
-- The key in the link is the permission. It works while the blog is off and ends after 7 days.
create function public.blog_preview(p_key text) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select public.post_full(p) from public.post_previews k join public.posts p on p.id = k.post_id where p_key ~ '^[0-9a-f]{64}$' and k.token_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and k.expires_at > now();
$$;
-- Adds one to a number for the day. Keeps nothing about the reader.
create function public.blog_view(p_slug text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if not public.feature_on('blog_enabled') then return; end if;
  select p.id into v_id from public.posts p where p.slug = left(p_slug, 80) and public.post_out(p);
  if v_id is null then return; end if;
  insert into public.post_views as v (post_id, day, views) values (v_id, (now() at time zone 'Africa/Lagos')::date, 1) on conflict (day, post_id) do update set views = v.views + 1 where v.views < 5000;
end;
$$;

create function public.my_blog() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); v_seen timestamptz;
begin
  if v_uid is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not public.feature_on('blog_enabled') then return jsonb_build_object('on', false, 'posts', '[]'::jsonb, 'unread', false, 'plug', null); end if;
  -- A person who has never opened the page has not read what came out after they joined.
  select coalesce((select seen_at from public.blog_seen where user_id = v_uid), (select created_at from public.profiles where id = v_uid), now()) into v_seen;
  return (select jsonb_build_object('on', true, 'posts', coalesce(jsonb_agg(q.x || jsonb_build_object('new', q.published_at > v_seen) order by q.published_at desc), '[]'::jsonb), 'unread', coalesce(bool_or(q.published_at > v_seen), false),
      'plug', (select public.post_card(g) from public.posts g where g.status = 'published' and g.category = 'plug' and public.post_out(g) order by g.published_at desc limit 1))
    from (select public.post_card(p) as x, p.published_at from public.posts p where p.status = 'published' and public.post_out(p) order by p.published_at desc limit 2) q);
end;
$$;
create function public.my_blog_seen() returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  insert into public.blog_seen as b (user_id, seen_at) values (auth.uid(), now()) on conflict (user_id) do update set seen_at = now() where b.seen_at < now() - interval '1 minute';
end;
$$;

-- ── Jobs ─────────────────────────────────────────────────────────────────────

create function public.blog_publish_due() returns integer language plpgsql security definer set search_path to 'public' as $$
declare v record; n integer := 0;
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  for v in update public.posts set status = 'published', published_at = coalesce(published_at, publish_at, now()), publish_at = null, version = version + 1, updated_at = now() where status = 'scheduled' and publish_at <= now() returning id, title loop
    insert into public.audit_log (actor, action, table_name, record_id, payload) values ('system', 'post_publish', 'posts', v.id, jsonb_build_object('title', v.title, 'to', 'published', 'reason', 'scheduled'));
    n := n + 1;
  end loop;
  return n;
end;
$$;
create function public.blog_cleanup() returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  delete from public.post_previews where expires_at < now();
  delete from public.post_views where day < (now() at time zone 'Africa/Lagos')::date - 400;
end;
$$;
do $$
begin
  perform cron.schedule('askalert-blog-publish', '*/5 * * * *', $job$select public.blog_publish_due();$job$);
  perform cron.schedule('askalert-blog-cleanup', '50 2 * * *', $job$select public.blog_cleanup();$job$);
exception when others then raise notice 'cron is not available here';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['post_desk()', 'post_writers_publish()', 'post_mine(uuid)', 'post_audit(text, uuid, jsonb)', 'post_problem(public.posts)', 'post_card(public.posts)', 'post_out(public.posts)', 'post_full(public.posts)', 'blog_publish_due()', 'blog_cleanup()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['admin_posts(text, timestamptz)', 'admin_post_open(uuid)', 'admin_post_save(uuid, jsonb, boolean)', 'admin_post_revision(uuid)', 'admin_post_status(uuid, text, text, timestamptz)', 'admin_post_preview(uuid)', 'admin_save_blog_settings(boolean, text)', 'admin_top_posts()', 'my_blog()', 'my_blog_seen()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  foreach f in array array['blog_list(text, integer)', 'blog_post(text)', 'blog_sitemap()', 'blog_preview(text)', 'blog_view(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated, service_role', f);
  end loop;
end;
$$;
