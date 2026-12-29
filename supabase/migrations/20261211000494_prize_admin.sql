-- Prize Draw, part 2: making a campaign, the checks before it goes live, and the free way in. Off.
-- Down: supabase/rollbacks/20261211000494_prize_admin.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('prize_freeze_hours', 48, 24, 168, 'plug', 'hours', 'Prize Draw: entries close this long before the end date'),
  ('prize_claim_days', 7, 3, 30, 'plug', 'days', 'Prize Draw: time a winner has to confirm')
on conflict (key) do nothing;

create function public.prize_closes_at(c public.prize_campaigns)
returns timestamptz language sql stable security definer set search_path = public as $$
  select coalesce(c.frozen_at, c.ends_at - make_interval(hours => public.usage_setting('prize_freeze_hours', 48)));
$$;
create function public.prize_audit(p_action text, p_id uuid, p_payload jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (coalesce(auth.uid()::text, 'system'), p_action, 'prize_campaigns', p_id, p_payload);
$$;
create function public.prize_reason(p_reason text)
returns text language plpgsql immutable set search_path = public as $$
begin
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  return btrim(p_reason);
end;
$$;

create function public.prize_picture(p_campaign uuid)
returns public.club_images language sql stable security definer set search_path = public as $$
  select * from public.club_images where owner_kind = 'prize' and owner_id = p_campaign and removed_at is null and status not in ('pending', 'rejected') order by created_at desc limit 1;
$$;
-- What must be true before a campaign goes live. Every line has to say yes.
create function public.prize_checks(c public.prize_campaigns)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'legal', exists (select 1 from public.legal_signoffs where scope = 'prize_draw'),
    'terms', c.terms_version > 0 and btrim(c.terms_text) <> '',
    'image', coalesce((select i.status = 'clean' and btrim(i.alt) <> '' from public.prize_picture(c.id) i where i.id is not null), false),
    'seed', c.seed_commitment is not null and exists (select 1 from public.prize_seeds where campaign_id = c.id),
    'dates', public.prize_closes_at(c) > timezone('utc', now()),
    'alone', not exists (select 1 from public.prize_campaigns o where o.id <> c.id and o.status = 'LIVE' and (o.eligible_mode = c.eligible_mode or 'both' in (o.eligible_mode, c.eligible_mode))));
$$;

create function public.admin_prize_campaigns()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_staff(true);
  return jsonb_build_object('on', public.feature_on('prize_draw_enabled'),
    'signoffs', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', recorded_at, 'note', reference_note, 'document', document_path) order by recorded_at desc) from public.legal_signoffs), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'description', c.description, 'prize_type', c.prize_type, 'prize_value_kobo', c.prize_value_kobo, 'period_months', c.period_months,
        'starts_on', (c.starts_at at time zone 'Africa/Lagos')::date, 'ends_at', c.ends_at, 'closes_at', public.prize_closes_at(c), 'status', c.status, 'max_entries_per_user', c.max_entries_per_user,
        'min_job_value_kobo', c.min_job_value_kobo, 'entries_per_referrals', c.entries_per_referrals, 'eligible_mode', c.eligible_mode, 'terms_version', c.terms_version, 'terms_text', c.terms_text,
        'seed_commitment', c.seed_commitment, 'free_entry_enabled', c.free_entry_enabled, 'frozen_at', c.frozen_at, 'entries_hash', c.entries_hash, 'drand_round', c.drand_round, 'cancel_reason', c.cancel_reason,
        'entries', (select count(*) from public.prize_entries e where e.campaign_id = c.id and e.status = 'ACTIVE'), 'removed', (select count(*) from public.prize_entries e where e.campaign_id = c.id and e.status = 'REMOVED'),
        'checks', public.prize_checks(c), 'image', (select jsonb_build_object('id', i.id, 'path', i.storage_path, 'thumb', coalesce(i.thumb_path, i.storage_path), 'alt', i.alt, 'status', i.status) from public.prize_picture(c.id) i where i.id is not null)
      ) order by c.created_at desc) from public.prize_campaigns c), '[]'::jsonb));
end;
$$;

create function public.admin_save_prize_campaign(p_id uuid, p_fields jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare c public.prize_campaigns; v_old public.prize_campaigns; f public.prize_campaigns; v_start date;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_id is not null then
    select * into v_old from public.prize_campaigns where id = p_id for update;
    if v_old.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if v_old.status <> 'DRAFT' then raise exception 'prize_locked' using errcode = '22023'; end if;
  end if;
  begin
    -- Only these fields are read. Status, seed, hash and dates worked out here cannot be sent in.
    f.title := btrim(p_fields ->> 'title'); f.description := btrim(coalesce(p_fields ->> 'description', '')); f.prize_type := p_fields ->> 'prize_type';
    f.prize_value_kobo := (p_fields ->> 'prize_value_kobo')::bigint; f.period_months := (p_fields ->> 'period_months')::integer; v_start := (p_fields ->> 'starts_on')::date;
    f.max_entries_per_user := coalesce((p_fields ->> 'max_entries_per_user')::integer, 3); f.min_job_value_kobo := coalesce((p_fields ->> 'min_job_value_kobo')::bigint, 0);
    f.entries_per_referrals := coalesce((p_fields ->> 'entries_per_referrals')::integer, 5); f.eligible_mode := p_fields ->> 'eligible_mode';
    f.terms_text := btrim(coalesce(p_fields ->> 'terms_text', '')); f.free_entry_enabled := coalesce((p_fields ->> 'free_entry_enabled')::boolean, false);
    f.starts_at := v_start::timestamp at time zone 'Africa/Lagos';
    f.ends_at := (v_start + make_interval(months => f.period_months)) at time zone 'Africa/Lagos';
    f.terms_version := case when f.terms_text = '' then coalesce(v_old.terms_version, 0) when f.terms_text is distinct from v_old.terms_text then coalesce(v_old.terms_version, 0) + 1 else v_old.terms_version end;
    if p_id is null then
      insert into public.prize_campaigns (title, description, prize_type, prize_value_kobo, period_months, starts_at, ends_at, max_entries_per_user, min_job_value_kobo, entries_per_referrals, eligible_mode, terms_version, terms_text, free_entry_enabled, created_by)
      values (f.title, f.description, f.prize_type, f.prize_value_kobo, f.period_months, f.starts_at, f.ends_at, f.max_entries_per_user, f.min_job_value_kobo, f.entries_per_referrals, f.eligible_mode, f.terms_version, f.terms_text, f.free_entry_enabled, auth.uid())
      returning * into c;
    else
      update public.prize_campaigns set title = f.title, description = f.description, prize_type = f.prize_type, prize_value_kobo = f.prize_value_kobo, period_months = f.period_months, starts_at = f.starts_at, ends_at = f.ends_at,
        max_entries_per_user = f.max_entries_per_user, min_job_value_kobo = f.min_job_value_kobo, entries_per_referrals = f.entries_per_referrals, eligible_mode = f.eligible_mode, terms_version = f.terms_version, terms_text = f.terms_text,
        free_entry_enabled = f.free_entry_enabled, updated_at = timezone('utc', now()) where id = p_id returning * into c;
    end if;
  exception when check_violation or not_null_violation or data_exception then
    raise exception 'fields_invalid' using errcode = '22023';
  end;
  perform public.prize_audit(case when p_id is null then 'prize_campaign_made' else 'prize_campaign_changed' end, c.id,
    jsonb_strip_nulls(jsonb_build_object('from', to_jsonb(v_old) - 'terms_text' - 'description' - 'created_by', 'to', to_jsonb(c) - 'terms_text' - 'description' - 'created_by')));
  return c.id;
end;
$$;

-- Makes the seed and shows only its hash. Nobody, staff included, can read the seed before the draw.
create function public.admin_prize_make_seed(p_id uuid)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_seed text := encode(extensions.gen_random_bytes(32), 'hex'); v_hash text := encode(extensions.digest(v_seed, 'sha256'), 'hex');
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.prize_campaigns set seed_commitment = v_hash, updated_at = timezone('utc', now()) where id = p_id and status = 'DRAFT' and seed_commitment is null;
  if not found then raise exception 'prize_locked' using errcode = '22023'; end if;
  insert into public.prize_seeds (campaign_id, seed) values (p_id, v_seed);
  perform public.prize_audit('prize_seed_made', p_id, jsonb_build_object('seed_commitment', v_hash));
  return v_hash;
end;
$$;

create function public.admin_prize_image_alt(p_id uuid, p_alt text)
returns void language plpgsql security definer set search_path = public as $$
declare v_alt text := btrim(coalesce(p_alt, ''));
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_alt) not between 5 and 200 then raise exception 'fields_invalid' using errcode = '22023'; end if;
  update public.club_images set alt = v_alt where id = (select id from public.prize_picture(p_id)) and exists (select 1 from public.prize_campaigns where id = p_id and status = 'DRAFT');
  if not found then raise exception 'prize_locked' using errcode = '22023'; end if;
  perform public.prize_audit('prize_image_described', p_id, '{}'::jsonb);
end;
$$;

create function public.admin_prize_go_live(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.prize_campaigns; v_no text;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('prize_live'));
  select * into c from public.prize_campaigns where id = p_id for update;
  if c.id is null or c.status <> 'DRAFT' then raise exception 'prize_locked' using errcode = '22023'; end if;
  select string_agg(key, ',' order by key) into v_no from jsonb_each(public.prize_checks(c)) where value <> 'true'::jsonb;
  if v_no is not null then raise exception 'not_ready: %', v_no using errcode = '22023'; end if;
  update public.prize_campaigns set status = 'LIVE', updated_at = timezone('utc', now()) where id = p_id;
  perform public.prize_audit('prize_campaign_live', p_id, jsonb_build_object('reason', public.prize_reason(p_reason), 'terms_version', c.terms_version, 'seed_commitment', c.seed_commitment));
end;
$$;

-- Entries stay as they are, for the record.
create function public.admin_prize_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_reason text; v_from text;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  v_reason := public.prize_reason(p_reason);
  select status into v_from from public.prize_campaigns where id = p_id for update;
  if v_from is null or v_from not in ('DRAFT', 'LIVE', 'CLOSED') then raise exception 'prize_locked' using errcode = '22023'; end if;
  -- The friends behind its tickets can count in a later draw.
  delete from public.prize_entry_friends f using public.prize_entries e where e.id = f.entry_id and e.campaign_id = p_id;
  update public.prize_campaigns set status = 'CANCELLED', cancel_reason = v_reason, updated_at = timezone('utc', now()) where id = p_id;
  perform public.prize_audit('prize_campaign_cancelled', p_id, jsonb_build_object('from', v_from, 'reason', v_reason));
end;
$$;

create function public.admin_record_legal_signoff(p_note text, p_document text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_note, ''))) not between 20 and 1000 or char_length(p_document) > 300 then raise exception 'fields_invalid' using errcode = '22023'; end if;
  insert into public.legal_signoffs (scope, recorded_by, reference_note, document_path) values ('prize_draw', auth.uid(), btrim(p_note), nullif(btrim(coalesce(p_document, '')), '')) returning id into v_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'legal_signoff_recorded', 'legal_signoffs', v_id, jsonb_build_object('scope', 'prize_draw'));
  return v_id;
end;
$$;

-- Who may take part: a live account with a checked number, on this side of the app, and not staff.
create function public.prize_eligible(p_user uuid, c public.prize_campaigns)
returns boolean language sql stable security definer set search_path = public as $$
  select public.plug_person_active(p_user)
     and exists (select 1 from public.verified_phones where user_id = p_user and released_at is null)
     and not exists (select 1 from public.user_roles where user_id = p_user and role like 'admin%' and status = 'active')
     and (c.eligible_mode <> 'vendor' or exists (select 1 from public.vendor_profiles where user_id = p_user));
$$;
create function public.prize_open(c public.prize_campaigns)
returns boolean language sql stable security definer set search_path = public as $$
  select public.feature_on('prize_draw_enabled') and c.status = 'LIVE' and c.frozen_at is null and timezone('utc', now()) >= c.starts_at and timezone('utc', now()) < public.prize_closes_at(c);
$$;
create function public.prize_entry_add(p_campaign uuid, p_user uuid, p_source text, p_count integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('prize_tickets:' || p_campaign::text));
  insert into public.prize_entries (campaign_id, user_id, ticket_number, source, earned_from_cleared_count)
  select p_campaign, p_user, coalesce(max(ticket_number), 0) + 1, p_source, p_count from public.prize_entries where campaign_id = p_campaign returning id into v_id;
  return v_id;
end;
$$;
create function public.prize_agree(p_user uuid, c public.prize_campaigns, p_adult boolean, p_terms_version integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_adult is not true then raise exception 'adult_required' using errcode = '22023'; end if;
  if p_terms_version is distinct from c.terms_version then raise exception 'terms_changed' using errcode = '22023'; end if;
  insert into public.prize_consents (campaign_id, user_id, terms_version) values (c.id, p_user, c.terms_version) on conflict do nothing;
end;
$$;

-- The way in with no purchase and no invites. One for each person in a campaign.
create function public.my_prize_free_entry(p_campaign uuid, p_adult boolean, p_terms_version integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); c public.prize_campaigns; v_id uuid;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into c from public.prize_campaigns where id = p_campaign for share;
  if c.id is null or not public.prize_open(c) or not c.free_entry_enabled then raise exception 'entry_closed' using errcode = '22023'; end if;
  if not public.prize_eligible(v_uid, c) then raise exception 'not_eligible' using errcode = '22023'; end if;
  perform public.prize_agree(v_uid, c, p_adult, p_terms_version);
  perform pg_advisory_xact_lock(hashtext('prize_user:' || v_uid::text));
  if exists (select 1 from public.prize_entries where campaign_id = c.id and user_id = v_uid and source = 'FREE_ENTRY') then raise exception 'already_entered' using errcode = '22023'; end if;
  if (select count(*) from public.prize_entries where campaign_id = c.id and user_id = v_uid and status = 'ACTIVE') >= c.max_entries_per_user then raise exception 'entry_cap' using errcode = '22023'; end if;
  v_id := public.prize_entry_add(c.id, v_uid, 'FREE_ENTRY', 0);
  return jsonb_build_object('ticket', (select ticket_number from public.prize_entries where id = v_id));
end;
$$;

revoke all on function public.prize_closes_at(public.prize_campaigns), public.prize_audit(text, uuid, jsonb), public.prize_reason(text), public.prize_picture(uuid), public.prize_checks(public.prize_campaigns),
  public.prize_eligible(uuid, public.prize_campaigns), public.prize_open(public.prize_campaigns), public.prize_entry_add(uuid, uuid, text, integer), public.prize_agree(uuid, public.prize_campaigns, boolean, integer)
  from public, anon, authenticated, service_role;
do $$
declare f text;
begin
  foreach f in array array['admin_prize_campaigns()', 'admin_save_prize_campaign(uuid, jsonb)', 'admin_prize_make_seed(uuid)', 'admin_prize_image_alt(uuid, text)', 'admin_prize_go_live(uuid, text)',
      'admin_prize_cancel(uuid, text)', 'admin_record_legal_signoff(text, text)', 'my_prize_free_entry(uuid, boolean, integer)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
