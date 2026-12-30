-- Prompt D, part 1: people we want as vendors, where they came from, and the invite links that bring them.
-- Nothing here sends a message. A person shares the link from their own phone.
-- Contact details sit in their own table. Only operations and super admin can read it.

insert into public.feature_switches (key, enabled) values ('vendor_nominations_enabled', false) on conflict (key) do nothing;

insert into public.price_settings (key, value_minor, min_minor, max_minor, unit, grp, label) values
  ('prospect_keep_days', 365, 30, 1825, 'days', 'supply', 'Contact details of a prospect are deleted after this long with no activity'),
  ('invite_remember_days', 60, 1, 180, 'days', 'supply', 'An opened invite link still counts after'),
  ('vendor_nominations_max', 3, 0, 10, 'count', 'supply', 'Colleagues one vendor can invite')
on conflict (key) do nothing;

create table public.recruit_sources (
  key text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  label text not null check (char_length(label) between 2 and 60),
  active boolean not null default true,
  sort integer not null default 100,
  updated_by uuid,
  updated_at timestamptz not null default timezone('utc', now())
);
insert into public.recruit_sources (key, label, sort) values
  ('vendor_nomination', 'Vendor nomination', 10), ('buyer_nomination', 'Buyer nomination', 20), ('field_recruiter', 'Field recruiter', 30),
  ('trade_shop', 'Trade shop', 40), ('association', 'Association', 50), ('estate_manager', 'Estate or facility manager', 60),
  ('social_listing', 'Social listing', 70), ('technical_college', 'Technical college', 80), ('paid_ad', 'Paid ad', 90),
  ('google_places', 'Google Places', 100), ('other', 'Other', 110);

create table public.prospects (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default 'PR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  source_key text not null references public.recruit_sources(key),
  category_slug text check (category_slug ~ '^[a-z0-9-]{1,60}$'),
  service_slug text check (service_slug ~ '^[a-z0-9-]{1,80}$'),
  area_slug text check (char_length(area_slug) <= 120),
  stage text not null default 'found' check (stage in ('found', 'contacted', 'replied', 'invited', 'signed_up', 'approved', 'first_quote', 'first_booking')),
  owner uuid references auth.users(id) on delete set null,
  notes text not null default '' check (char_length(notes) <= 1000),
  consent text not null default 'not_asked' check (consent in ('not_asked', 'agreed', 'refused')),
  do_not_contact boolean not null default false,
  google_place_id text unique check (char_length(google_place_id) between 5 and 300),
  recruiter_user_id uuid references auth.users(id) on delete set null,
  nominated_by uuid references public.vendor_profiles(id) on delete set null,
  vendor_profile_id uuid unique references public.vendor_profiles(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  last_activity_at timestamptz not null default timezone('utc', now())
);
create index prospects_stage_idx on public.prospects (stage, last_activity_at desc);
create index prospects_place_idx on public.prospects (category_slug, area_slug);

-- Only what a staff member typed from their own contact with this person.
create table public.prospect_contacts (
  prospect_id uuid primary key references public.prospects(id) on delete cascade,
  name text check (char_length(name) <= 120),
  phone text check (phone ~ '^\+[0-9]{8,15}$'),
  other text check (char_length(other) <= 200),
  typed_by uuid references auth.users(id) on delete set null,
  typed_at timestamptz not null default timezone('utc', now())
);
create unique index prospect_contacts_phone_key on public.prospect_contacts (phone) where phone is not null;

-- Kept after a deletion, so a person who said no is not added again. A keyed hash, never the number.
create table public.prospect_do_not_contact (
  phone_hash text primary key check (phone_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default timezone('utc', now())
);

create table public.prospect_stages (
  id bigint generated always as identity primary key,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  from_stage text,
  to_stage text not null,
  by_user uuid,
  created_at timestamptz not null default timezone('utc', now())
);
create index prospect_stages_prospect_idx on public.prospect_stages (prospect_id, id);

create table public.recruit_invites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  source_key text not null references public.recruit_sources(key),
  recruiter_user_id uuid references auth.users(id) on delete cascade,
  prospect_id uuid references public.prospects(id) on delete cascade,
  label text not null default '' check (char_length(label) <= 80),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  revoked_at timestamptz
);

-- One row per vendor account: the first link they opened. A second link never replaces it.
create table public.recruit_touches (
  user_id uuid primary key references auth.users(id) on delete cascade,
  invite_id uuid not null references public.recruit_invites(id) on delete cascade,
  prospect_id uuid references public.prospects(id) on delete set null,
  touched_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.recruit_sources enable row level security;
alter table public.prospects enable row level security;
alter table public.prospect_contacts enable row level security;
alter table public.prospect_do_not_contact enable row level security;
alter table public.prospect_stages enable row level security;
alter table public.recruit_invites enable row level security;
alter table public.recruit_touches enable row level security;
create policy recruit_sources_service on public.recruit_sources for all to service_role using (true) with check (true);
create policy prospects_staff on public.prospects for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations']));
create policy prospect_contacts_staff on public.prospect_contacts for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations']));
create policy prospect_do_not_contact_service on public.prospect_do_not_contact for all to service_role using (true) with check (true);
create policy prospect_stages_staff on public.prospect_stages for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations']));
create policy recruit_invites_staff on public.recruit_invites for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations']));
create policy recruit_touches_service on public.recruit_touches for all to service_role using (true) with check (true);
-- Everything goes through the functions below, which keep the history and the audit log.
revoke all on public.recruit_sources, public.prospects, public.prospect_contacts, public.prospect_do_not_contact, public.prospect_stages,
  public.recruit_invites, public.recruit_touches from anon, authenticated;

-- Helpers -------------------------------------------------------------------------------------------------------------
create or replace function public.supply_staff(p_roles text[]) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(p_roles) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.prospect_rank(p_stage text) returns integer
language sql immutable set search_path = public as $$
  select array_position(array['found', 'contacted', 'replied', 'invited', 'signed_up', 'approved', 'first_quote', 'first_booking'], p_stage);
$$;

/** A Nigerian or international number as +digits; null when it is not one. */
create or replace function public.prospect_phone(p_text text) returns text
language sql immutable set search_path = public as $$
  select case when d ~ '^0[789][01][0-9]{8}$' then '+234' || substr(d, 2)
              when d ~ '^234[789][01][0-9]{8}$' then '+' || d
              when btrim(coalesce(p_text, '')) like '+%' and d ~ '^[0-9]{8,15}$' then '+' || d end
    from (select regexp_replace(coalesce(p_text, ''), '[^0-9]', '', 'g') as d) x;
$$;

create or replace function public.supply_audit(p_action text, p_id uuid, p_payload jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'system'), p_action, 'prospects', p_id, coalesce(p_payload, '{}'::jsonb));
$$;

/** Moves a prospect forward and keeps the history. The later stages come from what the vendor does, never from staff. */
create or replace function public.prospect_move(p_id uuid, p_stage text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_from text;
begin
  select stage into v_from from public.prospects where id = p_id for update;
  if v_from is null or v_from = p_stage then return; end if;
  update public.prospects set stage = p_stage, updated_at = timezone('utc', now()), last_activity_at = timezone('utc', now()) where id = p_id;
  insert into public.prospect_stages (prospect_id, from_stage, to_stage, by_user) values (p_id, v_from, p_stage, p_by);
end;
$$;

create or replace function public.recruit_invite_code() returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_code text; v_set constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  loop
    select string_agg(substr(v_set, 1 + get_byte(b, i) % 32, 1), '') into v_code from (select extensions.gen_random_bytes(10) as b) x, generate_series(0, 9) i;
    exit when not exists (select 1 from public.recruit_invites where code = v_code);
  end loop;
  return v_code;
end;
$$;

-- Sources -------------------------------------------------------------------------------------------------------------
create or replace function public.admin_list_recruit_sources() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']);
  return coalesce((select jsonb_agg(jsonb_build_object('key', key, 'label', label, 'active', active) order by sort, label) from public.recruit_sources), '[]'::jsonb);
end;
$$;

create or replace function public.admin_save_recruit_source(p_key text, p_label text, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_label text := btrim(coalesce(p_label, '')); v_key text := nullif(btrim(coalesce(p_key, '')), '');
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  if char_length(v_label) not between 2 and 60 then raise exception 'label_required' using errcode = '22023'; end if;
  if v_key is null then
    v_key := left(btrim(regexp_replace(lower(v_label), '[^a-z0-9]+', '_', 'g'), '_'), 40);
    if v_key !~ '^[a-z0-9_]{2,40}$' then raise exception 'label_required' using errcode = '22023'; end if;
    if exists (select 1 from public.recruit_sources where key = v_key) then raise exception 'source_exists' using errcode = '22023'; end if;
    insert into public.recruit_sources (key, label, active, updated_by) values (v_key, v_label, coalesce(p_active, true), auth.uid());
  else
    update public.recruit_sources set label = v_label, active = coalesce(p_active, true), updated_by = auth.uid(), updated_at = timezone('utc', now()) where key = v_key;
    if not found then raise exception 'source_unknown' using errcode = '22023'; end if;
  end if;
  perform public.supply_audit('recruit_source_saved', null, jsonb_build_object('source', v_key, 'active', coalesce(p_active, true)));
  return jsonb_build_object('ok', true, 'key', v_key);
end;
$$;

-- Prospects -----------------------------------------------------------------------------------------------------------
create or replace function public.admin_list_prospects(p_stage text default null, p_source text default null, p_category text default null,
  p_area text default null, p_mine boolean default false, p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rows jsonb; v_total integer;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  with hit as (
    select p.* from public.prospects p
     where (p_stage is null or p.stage = p_stage) and (p_source is null or p.source_key = p_source)
       and (p_category is null or p.category_slug = p_category) and (p_area is null or p.area_slug = p_area)
       and (not coalesce(p_mine, false) or p.owner = auth.uid())
  )
  select (select count(*) from hit), coalesce((select jsonb_agg(x.j) from (
    select jsonb_build_object('id', h.id, 'ref', h.ref, 'source', h.source_key, 'category', h.category_slug, 'service', h.service_slug, 'area', h.area_slug, 'stage', h.stage,
             'consent', h.consent, 'do_not_contact', h.do_not_contact, 'mine', h.owner = auth.uid(), 'has_owner', h.owner is not null,
             'has_contact', exists (select 1 from public.prospect_contacts c where c.prospect_id = h.id),
             'has_place', h.google_place_id is not null, 'vendor_profile_id', h.vendor_profile_id, 'last_activity_at', h.last_activity_at, 'created_at', h.created_at) as j
      from hit h order by h.last_activity_at desc, h.id limit least(greatest(coalesce(p_limit, 50), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x), '[]'::jsonb)
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

create or replace function public.admin_get_prospect(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.prospects;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  select * into p from public.prospects where id = p_id;
  if p.id is null then raise exception 'prospect_unknown' using errcode = 'P0002'; end if;
  perform public.staff_read_record('prospect', p.id);
  return jsonb_build_object('id', p.id, 'ref', p.ref, 'source', p.source_key, 'category', p.category_slug, 'service', p.service_slug, 'area', p.area_slug,
    'stage', p.stage, 'notes', p.notes, 'consent', p.consent, 'do_not_contact', p.do_not_contact, 'google_place_id', p.google_place_id,
    'mine', p.owner = auth.uid(), 'has_owner', p.owner is not null, 'vendor_profile_id', p.vendor_profile_id, 'created_at', p.created_at, 'last_activity_at', p.last_activity_at,
    'contact', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'other', c.other, 'typed_at', c.typed_at) from public.prospect_contacts c where c.prospect_id = p.id),
    'deletes_at', case when exists (select 1 from public.prospect_contacts c where c.prospect_id = p.id) then p.last_activity_at + make_interval(days => public.usage_setting('prospect_keep_days', 365)) end,
    'history', coalesce((select jsonb_agg(jsonb_build_object('from', s.from_stage, 'to', s.to_stage, 'by_staff', s.by_user is not null, 'at', s.created_at) order by s.id) from public.prospect_stages s where s.prospect_id = p.id), '[]'::jsonb),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'code', i.code, 'revoked', i.revoked_at is not null, 'created_at', i.created_at) order by i.created_at) from public.recruit_invites i where i.prospect_id = p.id), '[]'::jsonb));
end;
$$;

/** Adds a prospect (p_id null) or changes one. Contact details are accepted only with the staff member's word that they come from the person. */
create or replace function public.admin_save_prospect(p_id uuid, p_fields jsonb, p_contact jsonb default null, p_own_contact boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.prospects; f jsonb := coalesce(p_fields, '{}'::jsonb); v_new boolean := p_id is null;
  v_notes text := btrim(coalesce(f ->> 'notes', '')); v_phone text; v_name text; v_other text;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  if not exists (select 1 from public.recruit_sources where key = f ->> 'source' and (active or p_id is not null)) then raise exception 'source_unknown' using errcode = '22023'; end if;
  if coalesce(f ->> 'consent', 'not_asked') not in ('not_asked', 'agreed', 'refused') then raise exception 'invalid_consent' using errcode = '22023'; end if;
  if char_length(v_notes) > 1000 then raise exception 'text_too_long' using errcode = '22023'; end if;
  -- Contact details have one place, which can be deleted. They are refused in the notes.
  if v_notes ~ '[0-9][0-9 ()-]{7,}[0-9]' or position('@' in v_notes) > 0 then raise exception 'notes_have_contact' using errcode = '22023'; end if;
  if v_new then
    insert into public.prospects (source_key, created_by, owner) values (f ->> 'source', auth.uid(), auth.uid()) returning * into p;
    insert into public.prospect_stages (prospect_id, to_stage, by_user) values (p.id, 'found', auth.uid());
  else
    select * into p from public.prospects where id = p_id for update;
    if p.id is null then raise exception 'prospect_unknown' using errcode = 'P0002'; end if;
  end if;
  begin
    update public.prospects set source_key = f ->> 'source', category_slug = nullif(btrim(f ->> 'category'), ''), service_slug = nullif(btrim(f ->> 'service'), ''),
        area_slug = nullif(btrim(f ->> 'area'), ''), notes = v_notes, consent = coalesce(f ->> 'consent', 'not_asked'), do_not_contact = coalesce((f ->> 'do_not_contact')::boolean, false),
        google_place_id = nullif(btrim(coalesce(f ->> 'google_place_id', '')), ''), owner = case when coalesce((f ->> 'mine')::boolean, false) then auth.uid() else p.owner end,
        updated_at = timezone('utc', now()), last_activity_at = timezone('utc', now())
     where id = p.id;
  exception when unique_violation then raise exception 'already_listed' using errcode = '22023';
  end;
  if p_contact is not null then
    if not coalesce(p_own_contact, false) then raise exception 'own_contact_required' using errcode = '22023'; end if;
    v_name := nullif(btrim(coalesce(p_contact ->> 'name', '')), '');
    v_other := nullif(btrim(coalesce(p_contact ->> 'other', '')), '');
    if btrim(coalesce(p_contact ->> 'phone', '')) <> '' then
      v_phone := public.prospect_phone(p_contact ->> 'phone');
      if v_phone is null then raise exception 'invalid_phone' using errcode = '22023'; end if;
      if exists (select 1 from public.prospect_do_not_contact where phone_hash = public.plug_hash('prospect', v_phone)) then raise exception 'said_no_before' using errcode = '22023'; end if;
      if exists (select 1 from public.prospect_contacts where phone = v_phone and prospect_id <> p.id) then raise exception 'already_listed' using errcode = '22023'; end if;
    end if;
    if v_name is null and v_phone is null and v_other is null then
      delete from public.prospect_contacts where prospect_id = p.id;
    else
      insert into public.prospect_contacts (prospect_id, name, phone, other, typed_by) values (p.id, v_name, v_phone, v_other, auth.uid())
      on conflict (prospect_id) do update set name = excluded.name, phone = excluded.phone, other = excluded.other, typed_by = excluded.typed_by, typed_at = timezone('utc', now());
    end if;
  end if;
  perform public.supply_audit(case when v_new then 'prospect_added' else 'prospect_changed' end, p.id, jsonb_build_object('source', f ->> 'source', 'contact', p_contact is not null));
  return jsonb_build_object('ok', true, 'id', p.id);
end;
$$;

create or replace function public.admin_set_prospect_stage(p_id uuid, p_stage text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_now text; v_no boolean;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  if p_stage is null or p_stage not in ('found', 'contacted', 'replied', 'invited') then raise exception 'stage_not_by_hand' using errcode = '22023'; end if;
  select stage, do_not_contact into v_now, v_no from public.prospects where id = p_id;
  if v_now is null then raise exception 'prospect_unknown' using errcode = 'P0002'; end if;
  if public.prospect_rank(v_now) > 4 then raise exception 'already_signed_up' using errcode = '22023'; end if;
  if v_no and p_stage <> 'found' then raise exception 'do_not_contact' using errcode = '22023'; end if;
  perform public.prospect_move(p_id, p_stage, auth.uid());
  perform public.supply_audit('prospect_stage', p_id, jsonb_build_object('from', v_now, 'to', p_stage));
  return jsonb_build_object('ok', true);
end;
$$;

/** The person asked, or the entry was a mistake. A vendor's own account is not touched. */
create or replace function public.admin_delete_prospect(p_id uuid, p_reason text, p_do_not_contact boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text; v_phone text; v_vendor uuid; v_found boolean;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  v_reason := public.request_admin_reason(p_reason, true);
  if v_reason ~ '[0-9][0-9 ()-]{7,}[0-9]' or position('@' in v_reason) > 0 then raise exception 'notes_have_contact' using errcode = '22023'; end if;
  select true, vendor_profile_id into v_found, v_vendor from public.prospects where id = p_id for update;
  if v_found is null then raise exception 'prospect_unknown' using errcode = 'P0002'; end if;
  select phone into v_phone from public.prospect_contacts where prospect_id = p_id;
  if coalesce(p_do_not_contact, false) and v_phone is not null then
    insert into public.prospect_do_not_contact (phone_hash) values (public.plug_hash('prospect', v_phone)) on conflict do nothing;
  end if;
  if v_vendor is null then
    delete from public.prospects where id = p_id;
  else
    delete from public.prospect_contacts where prospect_id = p_id;
    update public.prospects set notes = '', google_place_id = null, updated_at = timezone('utc', now()) where id = p_id;
  end if;
  perform public.supply_audit('prospect_deleted', p_id, jsonb_build_object('reason', v_reason, 'kept_for_counts', v_vendor is not null));
  return jsonb_build_object('ok', true, 'kept_for_counts', v_vendor is not null);
end;
$$;

-- Invite links --------------------------------------------------------------------------------------------------------
create or replace function public.admin_make_recruit_invite(p_source text, p_prospect uuid default null, p_label text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_label text := btrim(coalesce(p_label, '')); v public.recruit_invites; p public.prospects; v_source text := p_source;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  if p_prospect is not null then
    select * into p from public.prospects where id = p_prospect;
    if p.id is null then raise exception 'prospect_unknown' using errcode = 'P0002'; end if;
    if p.do_not_contact then raise exception 'do_not_contact' using errcode = '22023'; end if;
    v_source := p.source_key;
    select * into v from public.recruit_invites where prospect_id = p_prospect and revoked_at is null limit 1;
  elsif not exists (select 1 from public.recruit_sources where key = p_source and active) then
    raise exception 'source_unknown' using errcode = '22023';
  end if;
  if char_length(v_label) > 80 or v_label ~ '[0-9][0-9 ()-]{7,}[0-9]' or position('@' in v_label) > 0 then raise exception 'notes_have_contact' using errcode = '22023'; end if;
  if v.id is null then
    insert into public.recruit_invites (code, source_key, prospect_id, label, created_by) values (public.recruit_invite_code(), v_source, p_prospect, v_label, auth.uid()) returning * into v;
    perform public.supply_audit('recruit_invite_made', p_prospect, jsonb_build_object('invite', v.id, 'source', v_source));
  end if;
  return jsonb_build_object('ok', true, 'id', v.id, 'code', v.code);
end;
$$;

create or replace function public.admin_list_recruit_invites() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'code', i.code, 'source', i.source_key, 'label', i.label, 'recruiter', i.recruiter_user_id is not null,
      'revoked', i.revoked_at is not null, 'created_at', i.created_at, 'signed_up', (select count(*) from public.recruit_touches t where t.invite_id = i.id)) order by i.created_at desc)
    from (select * from public.recruit_invites where prospect_id is null order by created_at desc limit 200) i), '[]'::jsonb);
end;
$$;

create or replace function public.admin_revoke_recruit_invite(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  v_reason := public.request_admin_reason(p_reason, true);
  update public.recruit_invites set revoked_at = timezone('utc', now()) where id = p_id and revoked_at is null;
  if not found then raise exception 'invite_unknown' using errcode = 'P0002'; end if;
  perform public.supply_audit('recruit_invite_stopped', null, jsonb_build_object('invite', p_id, 'reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;

/** Called by the person setting up a vendor account, with the first link this browser opened. The first one kept wins. */
create or replace function public.vendor_invite_claim(p_code text, p_touched_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); i public.recruit_invites; vp public.vendor_profiles; v_prospect uuid;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into vp from public.vendor_profiles where user_id = v_uid;
  if vp.id is null then return jsonb_build_object('ok', false, 'reason', 'no_profile'); end if;
  if exists (select 1 from public.recruit_touches where user_id = v_uid) then return jsonb_build_object('ok', true, 'kept', true); end if;
  -- Someone who already sent their details for review was not brought here by this link.
  if vp.submitted_at is not null or vp.reviewed_at is not null then return jsonb_build_object('ok', false, 'reason', 'too_late'); end if;
  select * into i from public.recruit_invites where code = upper(btrim(coalesce(p_code, ''))) and revoked_at is null;
  if i.id is null then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  if p_touched_at is null or p_touched_at > now() + interval '1 day' or p_touched_at < now() - make_interval(days => public.usage_setting('invite_remember_days', 60)) then
    return jsonb_build_object('ok', false, 'reason', 'too_old');
  end if;
  if i.recruiter_user_id = v_uid or exists (select 1 from public.prospects p where p.id = i.prospect_id and p.nominated_by = vp.id) then
    return jsonb_build_object('ok', false, 'reason', 'own_link');
  end if;
  insert into public.recruit_touches (user_id, invite_id, touched_at) values (v_uid, i.id, least(p_touched_at, now())) on conflict (user_id) do nothing;
  if not found then return jsonb_build_object('ok', true, 'kept', true); end if;
  -- A link made for one person fills that prospect once. Everyone else who uses a link gets a row of their own.
  update public.prospects set vendor_profile_id = vp.id where id = i.prospect_id and vendor_profile_id is null returning id into v_prospect;
  if v_prospect is null then
    insert into public.prospects (source_key, recruiter_user_id, vendor_profile_id) values (i.source_key, i.recruiter_user_id, vp.id)
    on conflict (vendor_profile_id) do nothing returning id into v_prospect;
    if v_prospect is not null then insert into public.prospect_stages (prospect_id, to_stage) values (v_prospect, 'found'); end if;
  end if;
  if v_prospect is not null then
    update public.recruit_touches set prospect_id = v_prospect where user_id = v_uid;
    perform public.prospect_move(v_prospect, 'signed_up', null);
  end if;
  return jsonb_build_object('ok', true, 'kept', false);
end;
$$;

-- A vendor invites colleagues -----------------------------------------------------------------------------------------
create or replace function public.my_vendor_invites() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare vp public.vendor_profiles;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into vp from public.vendor_profiles where user_id = auth.uid();
  if not public.feature_on('vendor_nominations_enabled') or vp.id is null or vp.status::text <> 'approved' then
    return jsonb_build_object('open', false, 'max', 0, 'invites', '[]'::jsonb);
  end if;
  return jsonb_build_object('open', true, 'max', public.usage_setting('vendor_nominations_max', 3),
    'categories', to_jsonb(vp.category_slugs),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('code', i.code, 'category', p.category_slug, 'joined', public.prospect_rank(p.stage) >= 5, 'approved', public.prospect_rank(p.stage) >= 6) order by p.created_at)
      from public.prospects p join public.recruit_invites i on i.prospect_id = p.id where p.nominated_by = vp.id), '[]'::jsonb));
end;
$$;

create or replace function public.vendor_nominate(p_category text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vp public.vendor_profiles; v_id uuid; v_code text;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into vp from public.vendor_profiles where user_id = auth.uid() for update;
  if vp.id is null or vp.status::text <> 'approved' then raise exception 'vendor_not_approved' using errcode = '42501'; end if;
  if not public.feature_on('vendor_nominations_enabled') then raise exception 'not_open' using errcode = '22023'; end if;
  if (select count(*) from public.prospects where nominated_by = vp.id) >= public.usage_setting('vendor_nominations_max', 3) then raise exception 'limit_reached' using errcode = '22023'; end if;
  if p_category is null or not (p_category = any (vp.category_slugs)) then raise exception 'invalid_category' using errcode = '22023'; end if;
  insert into public.prospects (source_key, category_slug, area_slug, nominated_by, stage) values ('vendor_nomination', p_category, vp.area_slugs[1], vp.id, 'invited') returning id into v_id;
  insert into public.prospect_stages (prospect_id, to_stage) values (v_id, 'invited');
  v_code := public.recruit_invite_code();
  insert into public.recruit_invites (code, source_key, prospect_id, created_by) values (v_code, 'vendor_nomination', v_id, auth.uid());
  return jsonb_build_object('ok', true, 'code', v_code);
end;
$$;

-- What a vendor does moves the prospect ------------------------------------------------------------------------------
create or replace function public.prospect_on_vendor_approved() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  update public.prospects set category_slug = coalesce(category_slug, new.category_slugs[1]), area_slug = coalesce(area_slug, new.area_slugs[1])
   where vendor_profile_id = new.id and public.prospect_rank(stage) < 6 returning id into v_id;
  if v_id is not null then perform public.prospect_move(v_id, 'approved', null); end if;
  return new;
exception when others then
  -- An approval never fails because of this record.
  perform public.ops_alert('prospect_on_vendor_approved', sqlstate);
  return new;
end;
$$;
drop trigger if exists zz_supply_prospect on public.vendor_profiles;
create trigger zz_supply_prospect after update of status on public.vendor_profiles for each row
  when (new.status = 'approved' and old.status is distinct from new.status) execute function public.prospect_on_vendor_approved();

/** Every hour: first quote, first booking, and the contact details that are old enough to delete. */
create or replace function public.prospects_run() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v_moved integer := 0; v_cleared integer;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  for r in select p.id, case when exists (select 1 from public.bookings b where b.vendor_profile_id = p.vendor_profile_id) then 'first_booking' else 'first_quote' end as stage
             from public.prospects p where p.vendor_profile_id is not null and p.stage in ('approved', 'first_quote')
              and (exists (select 1 from public.bookings b where b.vendor_profile_id = p.vendor_profile_id)
                or (p.stage = 'approved' and exists (select 1 from public.quotes q where q.vendor_profile_id = p.vendor_profile_id and q.status <> 'draft'))) limit 500 loop
    perform public.prospect_move(r.id, r.stage, null);
    v_moved := v_moved + 1;
  end loop;
  with old as (
    select id from public.prospects where last_activity_at < timezone('utc', now()) - make_interval(days => public.usage_setting('prospect_keep_days', 365))
  ), gone as (
    delete from public.prospect_contacts c using old where c.prospect_id = old.id returning c.prospect_id
  ), blank as (
    update public.prospects p set notes = '' from old where p.id = old.id and p.notes <> '' returning p.id
  ) select count(*) into v_cleared from gone;
  return jsonb_build_object('moved', v_moved, 'cleared', v_cleared);
end;
$$;
select cron.schedule('askalert-prospects', '35 * * * *', $job$select public.prospects_run();$job$);

-- Report: numbers only ------------------------------------------------------------------------------------------------
create or replace function public.admin_supply_report(p_by text default 'source', p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']);
  if p_by not in ('source', 'place') then raise exception 'invalid_group' using errcode = '22023'; end if;
  return (
    with p as (
      select x.*, public.prospect_rank(x.stage) as rank,
             (select min(s.created_at) from public.prospect_stages s where s.prospect_id = x.id and s.to_stage = 'signed_up') as signed_at,
             (select min(s.created_at) from public.prospect_stages s where s.prospect_id = x.id and s.to_stage = 'approved') as approved_at,
             x.vendor_profile_id is not null and (
               exists (select 1 from public.quotes q where q.vendor_profile_id = x.vendor_profile_id and q.created_at > timezone('utc', now()) - interval '30 days')
               or exists (select 1 from public.vendor_leads l where l.vendor_profile_id = x.vendor_profile_id and l.status in ('viewed', 'declined', 'questioned', 'quoted') and l.updated_at > timezone('utc', now()) - interval '30 days')) as active_30
        from public.prospects x
       where (p_from is null or x.created_at >= p_from) and (p_to is null or x.created_at < p_to + 1)
    ), rows as (
      select case when p_by = 'source' then p.source_key else coalesce(p.category_slug, 'not_set') end as a, case when p_by = 'place' then coalesce(p.area_slug, 'not_set') else '' end as b,
             array[count(*), count(*) filter (where rank >= 2), count(*) filter (where rank >= 3), count(*) filter (where rank >= 4), count(*) filter (where rank >= 5),
                   count(*) filter (where rank >= 6), count(*) filter (where rank >= 7), count(*) filter (where rank >= 8)] as reached,
             round((percentile_cont(0.5) within group (order by extract(epoch from approved_at - signed_at) / 3600) filter (where approved_at is not null and signed_at is not null))::numeric, 1) as hours_to_approval,
             count(*) filter (where active_30) as active_30
        from p group by 1, 2
    )
    select jsonb_build_object('by', p_by, 'rows', coalesce(jsonb_agg(jsonb_build_object('group', r.a, 'area', nullif(r.b, ''), 'reached', to_jsonb(r.reached),
             'hours_to_approval', r.hours_to_approval, 'active_30', r.active_30) order by r.reached[1] desc, r.a, r.b), '[]'::jsonb)) from rows r);
end;
$$;

revoke all on function public.supply_staff(text[]), public.prospect_rank(text), public.prospect_phone(text), public.supply_audit(text, uuid, jsonb), public.prospect_move(uuid, text, uuid),
  public.recruit_invite_code(), public.prospect_on_vendor_approved(), public.prospects_run() from public, anon, authenticated;
grant execute on function public.prospects_run() to service_role;
revoke all on function public.admin_list_recruit_sources(), public.admin_save_recruit_source(text, text, boolean), public.admin_list_prospects(text, text, text, text, boolean, integer, integer),
  public.admin_get_prospect(uuid), public.admin_save_prospect(uuid, jsonb, jsonb, boolean), public.admin_set_prospect_stage(uuid, text), public.admin_delete_prospect(uuid, text, boolean),
  public.admin_make_recruit_invite(text, uuid, text), public.admin_list_recruit_invites(), public.admin_revoke_recruit_invite(uuid, text), public.vendor_invite_claim(text, timestamptz),
  public.my_vendor_invites(), public.vendor_nominate(text), public.admin_supply_report(text, date, date) from public, anon;
grant execute on function public.admin_list_recruit_sources(), public.admin_save_recruit_source(text, text, boolean), public.admin_list_prospects(text, text, text, text, boolean, integer, integer),
  public.admin_get_prospect(uuid), public.admin_save_prospect(uuid, jsonb, jsonb, boolean), public.admin_set_prospect_stage(uuid, text), public.admin_delete_prospect(uuid, text, boolean),
  public.admin_make_recruit_invite(text, uuid, text), public.admin_list_recruit_invites(), public.admin_revoke_recruit_invite(uuid, text), public.vendor_invite_claim(text, timestamptz),
  public.my_vendor_invites(), public.vendor_nominate(text), public.admin_supply_report(text, date, date) to authenticated;
notify pgrst, 'reload schema';
