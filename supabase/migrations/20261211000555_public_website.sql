-- 555: the public website (H22). Website contact details and the floating WhatsApp button are edited in Admin, Settings, Website.
-- A newsletter list with a double opt-in. Five switches: four new ones off, and contact_draft_banner on (it keeps the banner that is
-- already on the Contact page). Nothing here reads or changes an amount, a fee, a payment or how money moves.
--   * website_settings: one row. Every change is checked here, written to the audit log, and read by the public site within 5 minutes.
--   * public_website(): what a signed-out visitor may see. Empty fields are left out, never sent as placeholders.
--   * newsletter_subscribers: staff read it through a function only. An address is confirmed from a link in an email, never by itself.
--   * newsletter_enabled cannot go on without an office address (for the email) and a recent check, made by the newsletter function,
--     that the unsubscribe secret and the mail sender are set.
-- Down: supabase/rollbacks/20261211000555_public_website.down.sql

insert into public.feature_switches (key, enabled, reason) values
  ('floating_whatsapp_enabled', false, 'Built off (H22)'),
  ('install_prompt_enabled', false, 'Built off (H22)'),
  ('newsletter_enabled', false, 'Built off (H22)'),
  ('buyer_banner_art', false, 'Built off (H22)'),
  ('contact_draft_banner', true, 'Keeps the DRAFT banner on Contact (H22)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- the settings
create table public.website_settings (
  id boolean primary key default true check (id),
  legal_name text not null default 'AskAlert Technologies Limited' check (length(legal_name) <= 120),
  rc_number text not null default '' check (rc_number = '' or rc_number ~ '^(RC|BN)?[0-9]{4,10}$'),
  whatsapp text not null default '' check (whatsapp = '' or whatsapp ~ '^\+[1-9][0-9]{7,14}$'),
  support_email text not null default '' check (support_email = '' or (length(support_email) <= 254 and support_email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$')),
  phone text not null default '' check (phone = '' or phone ~ '^\+[1-9][0-9]{7,14}$'),
  office_address text not null default '' check (length(office_address) <= 300),
  opening_hours text not null default '' check (length(opening_hours) <= 120),
  reply_time text not null default '' check (length(reply_time) <= 120),
  instagram text not null default '' check (instagram = '' or instagram ~ '^https://[^\s<>"]{4,200}$'),
  x text not null default '' check (x = '' or x ~ '^https://[^\s<>"]{4,200}$'),
  facebook text not null default '' check (facebook = '' or facebook ~ '^https://[^\s<>"]{4,200}$'),
  linkedin text not null default '' check (linkedin = '' or linkedin ~ '^https://[^\s<>"]{4,200}$'),
  tiktok text not null default '' check (tiktok = '' or tiktok ~ '^https://[^\s<>"]{4,200}$'),
  youtube text not null default '' check (youtube = '' or youtube ~ '^https://[^\s<>"]{4,200}$'),
  hero_message text not null default 'Hi AskAlert, I need help.' check (length(hero_message) between 2 and 300),
  fab_text text not null default 'Ask on WhatsApp' check (length(fab_text) between 2 and 40),
  fab_message text not null default 'Hi AskAlert, I need help.' check (length(fab_message) between 2 and 300),
  fab_side text not null default 'right' check (fab_side in ('left', 'right')),
  fab_delay integer not null default 3 check (fab_delay between 0 and 20),
  fab_motion boolean not null default true,
  fab_hide text[] not null default '{}' check (cardinality(fab_hide) <= 20),
  updated_by uuid,
  updated_at timestamptz not null default timezone('utc', now())
);
insert into public.website_settings (id) values (true);
alter table public.website_settings enable row level security;
revoke all on public.website_settings from public, anon, authenticated;
create policy website_settings_service on public.website_settings for all to service_role using (true) with check (true);

-- A Nigerian number typed as 0802..., 802... or +234 802... becomes +234802...; other countries need the +.
create function public.website_phone(p text) returns text language plpgsql immutable set search_path = public as $$
declare v text := btrim(coalesce(p, '')); d text;
begin
  if v = '' then return ''; end if;
  d := regexp_replace(v, '[^0-9]', '', 'g');
  if v ~ '^\s*\+' then return '+' || d; end if;
  if d ~ '^0[789][01][0-9]{8}$' then return '+234' || substr(d, 2); end if;
  if d ~ '^[789][01][0-9]{8}$' then return '+234' || d; end if;
  if d ~ '^234[0-9]{10}$' then return '+' || d; end if;
  raise exception 'phone_invalid' using errcode = '22023';
end;
$$;

create function public.website_settings_json(s public.website_settings) returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(s) - 'id' - 'updated_by';
$$;

create function public.admin_website_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'permission_denied' using errcode = '42501'; end if;
  return (select public.website_settings_json(s) || jsonb_build_object('can_edit', public.has_admin_role(array['admin_super', 'admin_operations']),
      'switches', jsonb_build_object('floating_whatsapp_enabled', public.feature_on('floating_whatsapp_enabled'), 'newsletter_enabled', public.feature_on('newsletter_enabled'),
        'contact_draft_banner', public.feature_on('contact_draft_banner'), 'install_prompt_enabled', public.feature_on('install_prompt_enabled'),
        'buyer_banner_art', public.feature_on('buyer_banner_art')))
    from public.website_settings s);
end;
$$;

-- Saves the fields it is given. Unknown fields are refused. Each saved change is one audit row naming the fields, not their values.
create function public.admin_save_website_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.website_settings;
  n public.website_settings;
  k text;
  v_text text[] := array['legal_name', 'rc_number', 'whatsapp', 'support_email', 'phone', 'office_address', 'opening_hours', 'reply_time',
    'instagram', 'x', 'facebook', 'linkedin', 'tiktok', 'youtube', 'hero_message', 'fab_text', 'fab_message', 'fab_side'];
  v_changed text[] := '{}';
  v_hide text[];
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'invalid_value' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p) loop
    if not (k = any (v_text) or k in ('fab_delay', 'fab_motion', 'fab_hide')) then raise exception 'setting_unknown: %', k using errcode = '22023'; end if;
  end loop;
  select * into s from public.website_settings for update;
  n := s;
  for k in select unnest(v_text) loop
    if p ? k then
      if jsonb_typeof(p -> k) <> 'string' then raise exception 'invalid_value: %', k using errcode = '22023'; end if;
      n := jsonb_populate_record(n, jsonb_build_object(k, regexp_replace(btrim(p ->> k), '\s+', ' ', 'g')));
    end if;
  end loop;
  -- Names of the social sites are not needed: only an https link is taken.
  n.whatsapp := public.website_phone(n.whatsapp);
  n.phone := public.website_phone(n.phone);
  n.support_email := lower(n.support_email);
  n.rc_number := upper(replace(n.rc_number, ' ', ''));
  if p ? 'fab_delay' then
    if jsonb_typeof(p -> 'fab_delay') <> 'number' then raise exception 'invalid_value: fab_delay' using errcode = '22023'; end if;
    n.fab_delay := (p ->> 'fab_delay')::numeric::integer;
  end if;
  if p ? 'fab_motion' then
    if jsonb_typeof(p -> 'fab_motion') <> 'boolean' then raise exception 'invalid_value: fab_motion' using errcode = '22023'; end if;
    n.fab_motion := (p ->> 'fab_motion')::boolean;
  end if;
  if p ? 'fab_hide' then
    if jsonb_typeof(p -> 'fab_hide') <> 'array' then raise exception 'invalid_value: fab_hide' using errcode = '22023'; end if;
    v_hide := array(select distinct btrim(x) from jsonb_array_elements_text(p -> 'fab_hide') x where btrim(x) <> '');
    if exists (select 1 from unnest(v_hide) h where h !~ '^/[a-z0-9/_-]{0,60}$') then raise exception 'invalid_value: fab_hide' using errcode = '22023'; end if;
    n.fab_hide := v_hide;
  end if;
  v_changed := array(select key from jsonb_each(public.website_settings_json(n)) e
                      where e.value is distinct from (public.website_settings_json(s) -> e.key) and key not in ('updated_at') order by key);
  if cardinality(v_changed) = 0 then return jsonb_build_object('ok', true, 'changed', false); end if;
  update public.website_settings set legal_name = n.legal_name, rc_number = n.rc_number, whatsapp = n.whatsapp, support_email = n.support_email, phone = n.phone,
      office_address = n.office_address, opening_hours = n.opening_hours, reply_time = n.reply_time, instagram = n.instagram, x = n.x, facebook = n.facebook,
      linkedin = n.linkedin, tiktok = n.tiktok, youtube = n.youtube, hero_message = n.hero_message, fab_text = n.fab_text, fab_message = n.fab_message,
      fab_side = n.fab_side, fab_delay = n.fab_delay, fab_motion = n.fab_motion, fab_hide = n.fab_hide, updated_by = auth.uid(), updated_at = timezone('utc', now())
   where id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'website_settings_changed', 'website_settings', null, jsonb_build_object('fields', to_jsonb(v_changed)));
  return jsonb_build_object('ok', true, 'changed', true, 'fields', to_jsonb(v_changed));
end;
$$;

-- Signed-out: what the public pages show. An empty field is left out. The floating button's words come only while it is on.
create function public.public_website() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'contact', (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(public.website_settings_json(s)) e
                 where e.key in ('legal_name', 'rc_number', 'whatsapp', 'support_email', 'phone', 'office_address', 'opening_hours', 'reply_time',
                   'instagram', 'x', 'facebook', 'linkedin', 'tiktok', 'youtube') and e.value <> '""'::jsonb),
    'hero_message', s.hero_message,
    'fab', case when public.feature_on('floating_whatsapp_enabled') then jsonb_build_object('text', s.fab_text, 'message', s.fab_message, 'side', s.fab_side,
             'delay', s.fab_delay, 'motion', s.fab_motion, 'hide', to_jsonb(s.fab_hide)) end,
    'install_prompt', public.feature_on('install_prompt_enabled'),
    'newsletter', public.feature_on('newsletter_enabled'),
    'draft_banner', public.feature_on('contact_draft_banner'),
    -- The largest share a buyer may release when the job starts, for the example slider. The same setting checkout reads.
    'split_max_start', least(100, greatest(0, public.usage_setting('two_part_max_start', 100)::integer)))
  from public.website_settings s;
$$;

-- ---------------------------------------------------------------- the newsletter
create table public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and length(email) <= 254 and email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'),
  source text not null check (source in ('footer', 'app_launch', 'blog', 'other')),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'unsubscribed')),
  consented_at timestamptz not null default timezone('utc', now()),
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  -- A hash of the secret in the confirmation link. The link itself is never stored.
  confirm_hash text check (confirm_hash is null or confirm_hash ~ '^[0-9a-f]{64}$'),
  confirm_sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);
create index newsletter_subscribers_status_idx on public.newsletter_subscribers (status, created_at desc);
alter table public.newsletter_subscribers enable row level security;
revoke all on public.newsletter_subscribers from public, anon, authenticated;
grant select on public.newsletter_subscribers to authenticated;
create policy newsletter_subscribers_staff_read on public.newsletter_subscribers for select to authenticated using (public.is_admin());
create policy newsletter_subscribers_service on public.newsletter_subscribers for all to service_role using (true) with check (true);

create function public.newsletter_service_only() returns void language plpgsql stable set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
end;
$$;

-- The newsletter function asks for this before it sends: the address the email must carry, and whether the switch is on.
create function public.service_newsletter_ready() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.newsletter_service_only();
  return (select jsonb_build_object('on', public.feature_on('newsletter_enabled'), 'legal_name', s.legal_name, 'office_address', s.office_address)
    from public.website_settings s);
end;
$$;

-- The newsletter function writes here when it has checked the unsubscribe secret and the sender. The switch needs a check under 10 minutes old.
insert into public.app_settings (key, value) values ('newsletter_mail_check', 'null'::jsonb) on conflict (key) do nothing;
create function public.service_newsletter_mail_checked(p_ready boolean, p_missing text[]) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.newsletter_service_only();
  update public.app_settings set value = jsonb_build_object('ready', coalesce(p_ready, false), 'missing', to_jsonb(coalesce(p_missing, '{}')), 'at', timezone('utc', now()))
   where key = 'newsletter_mail_check';
end;
$$;

-- A new address, or a new start for one that left or never confirmed. 'send' says whether an email goes out now: at most one every 10 minutes.
create function public.service_newsletter_subscribe(p_email text, p_source text, p_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(btrim(coalesce(p_email, ''))); r public.newsletter_subscribers;
begin
  perform public.newsletter_service_only();
  if not public.feature_on('newsletter_enabled') then raise exception 'newsletter_off' using errcode = '42501'; end if;
  if length(v_email) > 254 or v_email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then raise exception 'email_invalid' using errcode = '22023'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid_value' using errcode = '22023'; end if;
  select * into r from public.newsletter_subscribers where email = v_email for update;
  if r.id is not null and r.status = 'confirmed' then return jsonb_build_object('id', r.id, 'status', 'confirmed', 'send', false); end if;
  if r.id is not null and r.status = 'pending' and r.confirm_sent_at > timezone('utc', now()) - interval '10 minutes' then
    return jsonb_build_object('id', r.id, 'status', 'pending', 'send', false);
  end if;
  insert into public.newsletter_subscribers as n (email, source, status, consented_at, confirm_hash, confirm_sent_at)
  values (v_email, case when p_source in ('footer', 'app_launch', 'blog') then p_source else 'other' end, 'pending', timezone('utc', now()), p_hash, timezone('utc', now()))
  on conflict (email) do update set status = 'pending', consented_at = excluded.consented_at, confirm_hash = excluded.confirm_hash,
    confirm_sent_at = excluded.confirm_sent_at, unsubscribed_at = null, source = case when n.status = 'unsubscribed' then excluded.source else n.source end
  returning * into r;
  return jsonb_build_object('id', r.id, 'status', 'pending', 'send', true);
end;
$$;

-- The link in the email. It works for 7 days, once.
create function public.service_newsletter_confirm(p_id uuid, p_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.newsletter_subscribers;
begin
  perform public.newsletter_service_only();
  select * into r from public.newsletter_subscribers where id = p_id for update;
  if r.id is null then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if r.status = 'confirmed' then return jsonb_build_object('ok', true, 'code', 'already'); end if;
  if r.status <> 'pending' or r.confirm_hash is distinct from p_hash then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if r.confirm_sent_at < timezone('utc', now()) - interval '7 days' then return jsonb_build_object('ok', false, 'code', 'expired'); end if;
  update public.newsletter_subscribers set status = 'confirmed', confirmed_at = timezone('utc', now()), confirm_hash = null where id = r.id;
  return jsonb_build_object('ok', true, 'code', 'confirmed');
end;
$$;

-- From the one-click unsubscribe link (the existing unsubscribe function, group "newsletter").
create function public.service_newsletter_unsubscribe(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.newsletter_service_only();
  update public.newsletter_subscribers set status = 'unsubscribed', unsubscribed_at = timezone('utc', now()), confirm_hash = null
   where id = p_id and status <> 'unsubscribed';
  return jsonb_build_object('ok', true);
end;
$$;

-- Staff: the count, a search and a page of rows. Reading the list is written to the audit log: the addresses are personal data.
create function public.admin_newsletter_subscribers(p_q text default null, p_status text default null, p_limit integer default 50, p_offset integer default 0, p_export boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q text := nullif(left(lower(btrim(coalesce(p_q, ''))), 80), ''); v_like text; v_limit integer := least(greatest(coalesce(p_limit, 50), 1), case when p_export then 5000 else 200 end);
begin
  if not public.is_admin() then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_status is not null and p_status not in ('pending', 'confirmed', 'unsubscribed') then raise exception 'invalid_value' using errcode = '22023'; end if;
  v_like := case when v_q is null then null else '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when p_export then 'newsletter_exported' else 'newsletter_list_read' end, 'newsletter_subscribers', null,
          jsonb_build_object('searched', v_q is not null, 'status', p_status));
  return jsonb_build_object(
    'counts', (select jsonb_build_object('confirmed', count(*) filter (where status = 'confirmed'), 'pending', count(*) filter (where status = 'pending'),
                 'unsubscribed', count(*) filter (where status = 'unsubscribed'), 'app_launch', count(*) filter (where status = 'confirmed' and source = 'app_launch'))
               from public.newsletter_subscribers),
    'total', (select count(*) from public.newsletter_subscribers where (v_like is null or email like v_like) and (p_status is null or status = p_status)),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'email', x.email, 'source', x.source, 'status', x.status, 'consented_at', x.consented_at,
               'confirmed_at', x.confirmed_at, 'unsubscribed_at', x.unsubscribed_at) order by x.created_at desc, x.id), '[]'::jsonb)
             from (select * from public.newsletter_subscribers where (v_like is null or email like v_like) and (p_status is null or status = p_status)
                    order by created_at desc, id limit v_limit offset greatest(coalesce(p_offset, 0), 0)) x));
end;
$$;

-- The newsletter switch, from whichever screen it is turned: an office address for the email, and a mail check under 10 minutes old.
create function public.newsletter_switch_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if new.key = 'newsletter_enabled' and new.enabled and (tg_op = 'INSERT' or not old.enabled) then
    if coalesce((select office_address from public.website_settings), '') = '' then
      raise exception 'newsletter_needs_address' using errcode = '22023', hint = 'Add the office address in Settings, Website first: every newsletter email must carry it.';
    end if;
    select value into v from public.app_settings where key = 'newsletter_mail_check';
    if v is null or jsonb_typeof(v) <> 'object' or (v ->> 'at')::timestamptz < timezone('utc', now()) - interval '10 minutes' then
      raise exception 'newsletter_needs_check' using errcode = '22023', hint = 'Press "Check and turn on" in Settings, Website, so the mail setup is checked first.';
    end if;
    if not coalesce((v ->> 'ready')::boolean, false) then
      raise exception 'newsletter_mail_missing: %', coalesce(v ->> 'missing', '[]') using errcode = '22023', hint = 'Set UNSUBSCRIBE_SECRET and the notification sender secrets first.';
    end if;
  end if;
  return new;
end;
$$;
create trigger newsletter_switch_guard before insert or update on public.feature_switches for each row execute function public.newsletter_switch_guard();

revoke all on function public.website_phone(text) from public, anon, authenticated;
revoke all on function public.website_settings_json(public.website_settings) from public, anon, authenticated;
revoke all on function public.admin_website_settings() from public, anon;
revoke all on function public.admin_save_website_settings(jsonb) from public, anon;
revoke all on function public.public_website() from public;
revoke all on function public.newsletter_service_only() from public, anon, authenticated;
revoke all on function public.service_newsletter_ready() from public, anon, authenticated;
revoke all on function public.service_newsletter_mail_checked(boolean, text[]) from public, anon, authenticated;
revoke all on function public.service_newsletter_subscribe(text, text, text) from public, anon, authenticated;
revoke all on function public.service_newsletter_confirm(uuid, text) from public, anon, authenticated;
revoke all on function public.service_newsletter_unsubscribe(uuid) from public, anon, authenticated;
revoke all on function public.admin_newsletter_subscribers(text, text, integer, integer, boolean) from public, anon;
revoke all on function public.newsletter_switch_guard() from public, anon, authenticated;
grant execute on function public.admin_website_settings(), public.admin_save_website_settings(jsonb),
  public.admin_newsletter_subscribers(text, text, integer, integer, boolean) to authenticated, service_role;
grant execute on function public.public_website() to anon, authenticated, service_role;
grant execute on function public.service_newsletter_ready(), public.service_newsletter_mail_checked(boolean, text[]), public.service_newsletter_subscribe(text, text, text),
  public.service_newsletter_confirm(uuid, text), public.service_newsletter_unsubscribe(uuid) to service_role;

notify pgrst, 'reload schema';
