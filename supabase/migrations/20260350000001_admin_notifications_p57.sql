-- Prompt 57: admin notification centre, sounds, escalation, business hours.
-- Notification text is masked (phone numbers keep the last 4 digits only).

-- ---------------------------------------------------------------------------
-- admin_write_audit: allow service-role system events; record_id stays uuid-safe
-- ---------------------------------------------------------------------------
create or replace function public.admin_write_audit(
  p_action text,
  p_table_name text,
  p_record_id text,
  p_payload jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record_id uuid;
  v_actor text;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' and not public.is_admin() then
    raise exception 'Not authorised';
  end if;

  begin
    v_record_id := nullif(trim(p_record_id), '')::uuid;
  exception
    when invalid_text_representation then
      v_record_id := null;
  end;

  v_actor := coalesce(
    auth.jwt() ->> 'email',
    case when auth.role() = 'service_role' then 'service' else auth.uid()::text end,
    'system'
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    v_actor,
    p_action,
    p_table_name,
    v_record_id,
    coalesce(p_payload, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.admin_write_audit(text, text, text, jsonb) from public;
grant execute on function public.admin_write_audit(text, text, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.admin_notifications (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  severity text not null,
  title text not null,
  body text not null,
  entity_type text,
  entity_id text,
  deep_link text,
  dedupe_key text,
  audience text not null,
  audience_role text,
  audience_admin_id uuid references public.profiles (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  expires_at timestamptz,
  constraint admin_notifications_type_check check (type in (
    'human_requested', 'new_thread', 'inbound_waiting', 'assigned_to_you',
    'sla_warning', 'sla_breach', 'handback', 'dead_letter_alert',
    'template_failed', 'token_or_quality_alert', 'system', 'morning_digest'
  )),
  constraint admin_notifications_severity_check check (severity in ('info', 'warn', 'critical')),
  constraint admin_notifications_audience_check check (audience in ('all', 'role', 'admin')),
  constraint admin_notifications_audience_shape check (
    (audience = 'all' and audience_role is null and audience_admin_id is null)
    or (audience = 'role' and audience_role is not null and audience_admin_id is null)
    or (audience = 'admin' and audience_admin_id is not null)
  ),
  constraint admin_notifications_title_len check (char_length(title) between 1 and 180),
  constraint admin_notifications_body_len check (char_length(body) between 1 and 180)
);

create unique index if not exists admin_notifications_dedupe_uidx
  on public.admin_notifications (dedupe_key);

create index if not exists admin_notifications_created_idx
  on public.admin_notifications (created_at desc);

create table if not exists public.admin_notification_reads (
  notification_id uuid not null references public.admin_notifications (id) on delete cascade,
  admin_id uuid not null references public.profiles (id) on delete cascade,
  read_at timestamptz,
  dismissed_at timestamptz,
  primary key (notification_id, admin_id)
);

create index if not exists admin_notification_reads_admin_idx
  on public.admin_notification_reads (admin_id, read_at);

create table if not exists public.desk_settings (
  id integer primary key default 1,
  timezone text not null default 'Africa/Lagos',
  business_hours jsonb not null default '{
    "mon":{"start":"08:00","end":"20:00"},
    "tue":{"start":"08:00","end":"20:00"},
    "wed":{"start":"08:00","end":"20:00"},
    "thu":{"start":"08:00","end":"20:00"},
    "fri":{"start":"08:00","end":"20:00"},
    "sat":{"start":"08:00","end":"20:00"},
    "sun":{"start":"10:00","end":"16:00"}
  }'::jsonb,
  away_message text not null default 'Thanks for messaging AskAlert. Our team is away right now. A team member will reply at {{next_open}}.',
  sla_warn_minutes integer not null default 5,
  sla_breach_minutes integer not null default 15,
  operations_email text,
  escalation_enabled boolean not null default true,
  updated_at timestamptz not null default timezone('utc', now()),
  constraint desk_settings_singleton check (id = 1),
  constraint desk_settings_sla_order check (
    sla_warn_minutes >= 1
    and sla_breach_minutes > sla_warn_minutes
    and sla_breach_minutes <= 1440
  ),
  constraint desk_settings_away_len check (char_length(away_message) between 1 and 500)
);

drop trigger if exists desk_settings_set_updated_at on public.desk_settings;
create trigger desk_settings_set_updated_at
before update on public.desk_settings
for each row execute function public.set_updated_at();

insert into public.desk_settings (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.admin_sound_settings (
  admin_id uuid primary key references public.profiles (id) on delete cascade,
  sound_enabled boolean not null default true,
  volume numeric(3, 2) not null default 0.70,
  play_when_hidden boolean not null default true,
  updated_at timestamptz not null default timezone('utc', now()),
  constraint admin_sound_settings_volume_range check (volume >= 0 and volume <= 1)
);

drop trigger if exists admin_sound_settings_set_updated_at on public.admin_sound_settings;
create trigger admin_sound_settings_set_updated_at
before update on public.admin_sound_settings
for each row execute function public.set_updated_at();

create table if not exists public.desk_away_sends (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.threads (id) on delete cascade,
  window_bucket bigint not null,
  sent_at timestamptz not null default timezone('utc', now()),
  constraint desk_away_sends_window_unique unique (thread_id, window_bucket)
);

create table if not exists public.desk_escalation_emails (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid references public.threads (id) on delete cascade,
  dedupe_key text not null,
  to_email text not null,
  subject text not null,
  body text not null,
  status text not null default 'queued',
  created_at timestamptz not null default timezone('utc', now()),
  sent_at timestamptz,
  constraint desk_escalation_emails_dedupe_unique unique (dedupe_key),
  constraint desk_escalation_emails_status_check check (status in ('queued', 'sent', 'skipped'))
);

create index if not exists desk_escalation_emails_status_idx
  on public.desk_escalation_emails (status, created_at);

-- ---------------------------------------------------------------------------
-- RLS: admins only. Read state is per admin.
-- ---------------------------------------------------------------------------
alter table public.admin_notifications enable row level security;
alter table public.admin_notification_reads enable row level security;
alter table public.desk_settings enable row level security;
alter table public.admin_sound_settings enable row level security;
alter table public.desk_away_sends enable row level security;
alter table public.desk_escalation_emails enable row level security;

create or replace function public.admin_can_see_notification(
  p_audience text,
  p_audience_role text,
  p_audience_admin_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() and (
    p_audience = 'all'
    or (
      p_audience = 'role'
      and exists (
        select 1
        from public.user_roles ur
        where ur.user_id = auth.uid()
          and ur.status = 'active'
          and ur.role = p_audience_role
      )
    )
    or (p_audience = 'admin' and p_audience_admin_id = auth.uid())
  );
$$;

revoke all on function public.admin_can_see_notification(text, text, uuid) from public;
grant execute on function public.admin_can_see_notification(text, text, uuid) to authenticated;

drop policy if exists admin_notifications_admin_select on public.admin_notifications;
create policy admin_notifications_admin_select on public.admin_notifications
  for select to authenticated
  using (public.admin_can_see_notification(audience, audience_role, audience_admin_id));

drop policy if exists admin_notifications_service_all on public.admin_notifications;
create policy admin_notifications_service_all on public.admin_notifications
  for all to service_role
  using (true)
  with check (true);

drop policy if exists admin_notification_reads_own on public.admin_notification_reads;
create policy admin_notification_reads_own on public.admin_notification_reads
  for all to authenticated
  using (public.is_admin() and admin_id = auth.uid())
  with check (public.is_admin() and admin_id = auth.uid());

drop policy if exists admin_notification_reads_service_all on public.admin_notification_reads;
create policy admin_notification_reads_service_all on public.admin_notification_reads
  for all to service_role
  using (true)
  with check (true);

drop policy if exists desk_settings_admin_select on public.desk_settings;
create policy desk_settings_admin_select on public.desk_settings
  for select to authenticated
  using (public.is_admin());

drop policy if exists desk_settings_service_all on public.desk_settings;
create policy desk_settings_service_all on public.desk_settings
  for all to service_role
  using (true)
  with check (true);

drop policy if exists admin_sound_settings_own on public.admin_sound_settings;
create policy admin_sound_settings_own on public.admin_sound_settings
  for all to authenticated
  using (public.is_admin() and admin_id = auth.uid())
  with check (public.is_admin() and admin_id = auth.uid());

drop policy if exists admin_sound_settings_service_all on public.admin_sound_settings;
create policy admin_sound_settings_service_all on public.admin_sound_settings
  for all to service_role
  using (true)
  with check (true);

drop policy if exists desk_away_sends_admin_select on public.desk_away_sends;
create policy desk_away_sends_admin_select on public.desk_away_sends
  for select to authenticated
  using (public.is_admin());

drop policy if exists desk_away_sends_service_all on public.desk_away_sends;
create policy desk_away_sends_service_all on public.desk_away_sends
  for all to service_role
  using (true)
  with check (true);

drop policy if exists desk_escalation_emails_admin_select on public.desk_escalation_emails;
create policy desk_escalation_emails_admin_select on public.desk_escalation_emails
  for select to authenticated
  using (public.is_admin());

drop policy if exists desk_escalation_emails_service_all on public.desk_escalation_emails;
create policy desk_escalation_emails_service_all on public.desk_escalation_emails
  for all to service_role
  using (true)
  with check (true);

grant select on public.admin_notifications to authenticated, service_role;
grant insert, update, delete on public.admin_notifications to service_role;
grant select, insert, update, delete on public.admin_notification_reads to authenticated, service_role;
grant select on public.desk_settings to authenticated;
grant select, insert, update, delete on public.desk_settings to service_role;
grant select, insert, update, delete on public.admin_sound_settings to authenticated, service_role;
grant select on public.desk_away_sends to authenticated;
grant select, insert, update, delete on public.desk_away_sends to service_role;
grant select on public.desk_escalation_emails to authenticated;
grant select, insert, update, delete on public.desk_escalation_emails to service_role;

-- ---------------------------------------------------------------------------
-- Masking + business hours
-- ---------------------------------------------------------------------------
create or replace function public.desk_mask_text(p_text text)
returns text
language plpgsql
immutable
as $$
declare
  v_original text := left(coalesce(p_text, ''), 2000);
  v_text text := v_original;
  v_hit text;
  v_digits text;
begin
  for v_hit in
    select m[1]
    from regexp_matches(v_original, '\+?[0-9][0-9[:space:]().-]{6,}[0-9]', 'g') as m
  loop
    v_digits := regexp_replace(v_hit, '[^0-9]', '', 'g');
    if char_length(v_digits) >= 8 then
      v_text := replace(v_text, v_hit, '····' || right(v_digits, 4));
    end if;
  end loop;
  return left(btrim(v_text), 180);
end;
$$;

create or replace function public.desk_hours_valid(p_hours jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  v_key text;
  v_start text;
  v_end text;
begin
  if p_hours is null or jsonb_typeof(p_hours) <> 'object' then
    return false;
  end if;
  foreach v_key in array array['mon','tue','wed','thu','fri','sat','sun']
  loop
    if not (p_hours ? v_key) then
      return false;
    end if;
    v_start := coalesce(p_hours -> v_key ->> 'start', '');
    v_end := coalesce(p_hours -> v_key ->> 'end', '');
    if v_start = '' and v_end = '' then
      continue;
    end if;
    if v_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      return false;
    end if;
    if v_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      return false;
    end if;
    if v_start >= v_end then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create or replace function public.desk_local_minutes(p_at timestamptz, p_tz text)
returns table (dow int, minutes int, tz text)
language plpgsql
stable
as $$
declare
  v_tz text := coalesce(nullif(trim(p_tz), ''), 'Africa/Lagos');
  v_local timestamp;
begin
  begin
    v_local := timezone(v_tz, p_at);
  exception
    when others then
      v_tz := 'Africa/Lagos';
      v_local := timezone(v_tz, p_at);
  end;
  dow := extract(isodow from v_local)::int;
  minutes := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  tz := v_tz;
  return next;
end;
$$;

create or replace function public.desk_day_bounds(
  p_hours jsonb,
  p_dow int
)
returns table (start_min int, end_min int, start_label text)
language plpgsql
immutable
as $$
declare
  v_key text;
  v_start text;
  v_end text;
begin
  v_key := (array['mon','tue','wed','thu','fri','sat','sun'])[p_dow];
  v_start := coalesce(p_hours -> v_key ->> 'start', '');
  v_end := coalesce(p_hours -> v_key ->> 'end', '');
  if v_start = '' or v_end = '' or v_start >= v_end then
    return;
  end if;
  start_min := split_part(v_start, ':', 1)::int * 60 + split_part(v_start, ':', 2)::int;
  end_min := split_part(v_end, ':', 1)::int * 60 + split_part(v_end, ':', 2)::int;
  start_label := v_start;
  return next;
end;
$$;

create or replace function public.desk_is_open(
  p_at timestamptz,
  p_tz text,
  p_hours jsonb
)
returns boolean
language plpgsql
stable
as $$
declare
  v_dow int;
  v_minutes int;
  v_start int;
  v_end int;
begin
  select dow, minutes into v_dow, v_minutes
  from public.desk_local_minutes(p_at, p_tz);
  select start_min, end_min into v_start, v_end
  from public.desk_day_bounds(p_hours, v_dow);
  if v_start is null then
    return false;
  end if;
  return v_minutes >= v_start and v_minutes < v_end;
end;
$$;

create or replace function public.desk_next_opening_label(
  p_at timestamptz,
  p_tz text,
  p_hours jsonb
)
returns text
language plpgsql
stable
as $$
declare
  v_dow int;
  v_minutes int;
  v_tz text;
  v_add int;
  v_probe timestamptz;
  v_probe_dow int;
  v_start int;
  v_label text;
  v_names text[] := array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
begin
  select dow, minutes, tz into v_dow, v_minutes, v_tz
  from public.desk_local_minutes(p_at, p_tz);

  for v_add in 0..7 loop
    v_probe := p_at + make_interval(days => v_add);
    select dow into v_probe_dow from public.desk_local_minutes(v_probe, v_tz);
    select start_min, start_label into v_start, v_label
    from public.desk_day_bounds(p_hours, v_probe_dow);
    if v_start is null then
      continue;
    end if;
    if v_add = 0 and v_minutes >= v_start then
      continue;
    end if;
    if v_add = 0 then
      return 'today at ' || v_label;
    end if;
    if v_add = 1 then
      return 'tomorrow at ' || v_label;
    end if;
    return v_names[v_probe_dow] || ' at ' || v_label;
  end loop;
  return 'the next opening time';
end;
$$;

-- ---------------------------------------------------------------------------
-- notify_admins: de-dupe on dedupe_key, mask phones
-- ---------------------------------------------------------------------------
create or replace function public.notify_admins(
  p_type text,
  p_title text,
  p_body text,
  p_entity_type text default null,
  p_entity_id text default null,
  p_deep_link text default null,
  p_dedupe_key text default null,
  p_audience text default 'all',
  p_severity text default null,
  p_audience_role text default null,
  p_audience_admin_id uuid default null,
  p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_severity text;
  v_audience text := coalesce(nullif(trim(p_audience), ''), 'all');
  v_title text;
  v_body text;
  v_key text := nullif(trim(p_dedupe_key), '');
  v_role text := nullif(trim(p_audience_role), '');
  v_admin uuid := p_audience_admin_id;
begin
  if p_type not in (
    'human_requested', 'new_thread', 'inbound_waiting', 'assigned_to_you',
    'sla_warning', 'sla_breach', 'handback', 'dead_letter_alert',
    'template_failed', 'token_or_quality_alert', 'system', 'morning_digest'
  ) then
    raise exception 'invalid_notification_type';
  end if;

  if v_audience not in ('all', 'role', 'admin') then
    raise exception 'invalid_notification_audience';
  end if;

  if v_audience = 'all' then
    v_role := null;
    v_admin := null;
  elsif v_audience = 'role' then
    v_admin := null;
    if v_role is null then
      raise exception 'audience_role_required';
    end if;
  elsif v_admin is null then
    raise exception 'audience_admin_required';
  end if;

  v_severity := coalesce(nullif(trim(p_severity), ''), case p_type
    when 'sla_breach' then 'critical'
    when 'dead_letter_alert' then 'critical'
    when 'token_or_quality_alert' then 'critical'
    when 'template_failed' then 'warn'
    when 'sla_warning' then 'warn'
    when 'human_requested' then 'warn'
    else 'info'
  end);

  if v_severity not in ('info', 'warn', 'critical') then
    v_severity := 'info';
  end if;

  v_title := public.desk_mask_text(p_title);
  v_body := public.desk_mask_text(p_body);
  if v_title = '' then
    v_title := 'AskAlert desk';
  end if;
  if v_body = '' then
    v_body := 'Open the admin desk.';
  end if;

  if v_key is not null then
    select id into v_id
    from public.admin_notifications
    where dedupe_key = v_key;
    if v_id is not null then
      return v_id;
    end if;
  end if;

  insert into public.admin_notifications (
    type, severity, title, body, entity_type, entity_id, deep_link,
    dedupe_key, audience, audience_role, audience_admin_id, expires_at
  )
  values (
    p_type, v_severity, v_title, v_body, nullif(trim(p_entity_type), ''),
    nullif(trim(p_entity_id), ''), nullif(trim(p_deep_link), ''),
    v_key, v_audience, v_role, v_admin, p_expires_at
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;

  if v_id is null and v_key is not null then
    select id into v_id
    from public.admin_notifications
    where dedupe_key = v_key;
  end if;

  return v_id;
end;
$$;

revoke all on function public.notify_admins(text, text, text, text, text, text, text, text, text, text, uuid, timestamptz) from public;
grant execute on function public.notify_admins(text, text, text, text, text, text, text, text, text, text, uuid, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create or replace function public.desk_notify_thread_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last4 text;
  v_who text;
  v_minute text;
begin
  if new.channel is distinct from 'whatsapp' then
    return new;
  end if;

  v_minute := to_char(timezone('utc', now()), 'YYYYMMDDHH24MI');

  if tg_op = 'INSERT' then
    begin
      perform public.notify_admins(
        p_type => 'new_thread',
        p_title => 'New WhatsApp chat',
        p_body => 'A new WhatsApp conversation started.',
        p_entity_type => 'thread',
        p_entity_id => new.id::text,
        p_deep_link => '/whatsapp?thread=' || new.id::text,
        p_dedupe_key => 'new_thread:' || new.id::text,
        p_audience => 'all'
      );
    exception
      when others then
        null;
    end;
    return new;
  end if;

  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then
    begin
      perform public.notify_admins(
        p_type => 'assigned_to_you',
        p_title => 'A WhatsApp chat was assigned to you',
        p_body => 'Open the thread to reply.',
        p_entity_type => 'thread',
        p_entity_id => new.id::text,
        p_deep_link => '/whatsapp?thread=' || new.id::text,
        p_dedupe_key => 'assigned:' || new.id::text || ':' || new.assigned_to::text || ':' || v_minute,
        p_audience => 'admin',
        p_audience_admin_id => new.assigned_to,
        p_severity => 'info'
      );
    exception
      when others then
        null;
    end;
  end if;

  if coalesce(old.human_controlled, false) = false
     and new.desk_status = 'needs_human'
     and old.desk_status is distinct from 'needs_human' then
    begin
      select right(regexp_replace(coalesce(i.phone_e164, ''), '\D', '', 'g'), 4)
      into v_last4
      from public.whatsapp_identities i
      where i.id = new.whatsapp_identity_id;
      if char_length(coalesce(v_last4, '')) = 4 then
        v_who := 'Buyer ····' || v_last4;
      else
        v_who := 'A buyer';
      end if;
      perform public.notify_admins(
        p_type => 'human_requested',
        p_title => v_who || ' asked for a person',
        p_body => 'Open the Live WhatsApp desk to reply.',
        p_entity_type => 'thread',
        p_entity_id => new.id::text,
        p_deep_link => '/whatsapp?thread=' || new.id::text,
        p_dedupe_key => 'human_requested:' || new.id::text || ':' || v_minute,
        p_audience => 'all',
        p_severity => 'warn'
      );
    exception
      when others then
        null;
    end;
  end if;

  if coalesce(old.human_controlled, false) = true
     and coalesce(new.human_controlled, false) = false then
    begin
      perform public.notify_admins(
        p_type => 'handback',
        p_title => 'A chat was handed back to the bot',
        p_body => 'The bot will take the next message on this thread.',
        p_entity_type => 'thread',
        p_entity_id => new.id::text,
        p_deep_link => '/whatsapp?thread=' || new.id::text,
        p_dedupe_key => 'handback:' || new.id::text || ':' || v_minute,
        p_audience => 'all'
      );
    exception
      when others then
        null;
    end;
  end if;

  return new;
end;
$$;

drop trigger if exists desk_notify_thread_change_trg on public.threads;
create trigger desk_notify_thread_change_trg
after insert or update on public.threads
for each row execute function public.desk_notify_thread_change();

create or replace function public.desk_notify_human_action()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last4 text;
  v_who text;
  v_minute text;
begin
  if new.action is distinct from 'human_requested' or new.thread_id is null then
    return new;
  end if;

  v_minute := to_char(timezone('utc', now()), 'YYYYMMDDHH24MI');

  begin
    select right(regexp_replace(coalesce(i.phone_e164, ''), '\D', '', 'g'), 4)
    into v_last4
    from public.threads t
    left join public.whatsapp_identities i on i.id = t.whatsapp_identity_id
    where t.id = new.thread_id;

    if char_length(coalesce(v_last4, '')) = 4 then
      v_who := 'Buyer ····' || v_last4;
    else
      v_who := 'A buyer';
    end if;

    perform public.notify_admins(
      p_type => 'human_requested',
      p_title => v_who || ' asked for a person',
      p_body => 'Open the Live WhatsApp desk to reply.',
      p_entity_type => 'thread',
      p_entity_id => new.thread_id::text,
      p_deep_link => '/whatsapp?thread=' || new.thread_id::text,
      p_dedupe_key => 'human_requested:' || new.thread_id::text || ':' || v_minute,
      p_audience => 'all',
      p_severity => 'warn'
    );
  exception
    when others then
      null;
  end;

  return new;
end;
$$;

drop trigger if exists desk_notify_human_action_trg on public.whatsapp_admin_actions;
create trigger desk_notify_human_action_trg
after insert on public.whatsapp_admin_actions
for each row execute function public.desk_notify_human_action();

create or replace function public.desk_notify_inbound_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_human boolean;
  v_channel text;
  v_preview text;
  v_body text;
begin
  if new.direction is distinct from 'in' then
    return new;
  end if;
  if new.sender_role is distinct from 'buyer' then
    return new;
  end if;
  if coalesce(new.is_internal, false) or coalesce(new.backfilled, false) then
    return new;
  end if;
  if new.channel is distinct from 'whatsapp' or new.thread_id is null then
    return new;
  end if;
  if upper(btrim(coalesce(new.body, ''))) in ('HUMAN', 'AGENT', 'SUPPORT') then
    return new;
  end if;

  select t.human_controlled, t.channel
  into v_human, v_channel
  from public.threads t
  where t.id = new.thread_id;

  if not found or coalesce(v_human, false) = false or v_channel is distinct from 'whatsapp' then
    return new;
  end if;

  v_preview := public.desk_mask_text(left(coalesce(new.body, ''), 80));
  if v_preview = '' then
    v_body := 'New message while a person is handling this chat.';
  else
    v_body := left('New message: ' || v_preview, 180);
  end if;

  begin
    perform public.notify_admins(
      p_type => 'inbound_waiting',
      p_title => 'Buyer is waiting on WhatsApp',
      p_body => v_body,
      p_entity_type => 'thread',
      p_entity_id => new.thread_id::text,
      p_deep_link => '/whatsapp?thread=' || new.thread_id::text,
      p_dedupe_key => 'inbound:' || new.id::text,
      p_audience => 'all',
      p_severity => 'info'
    );
  exception
    when others then
      null;
  end;

  return new;
end;
$$;

drop trigger if exists desk_notify_inbound_message_trg on public.messages;
create trigger desk_notify_inbound_message_trg
after insert on public.messages
for each row execute function public.desk_notify_inbound_message();

-- ---------------------------------------------------------------------------
-- Read RPCs
-- ---------------------------------------------------------------------------
create or replace function public.admin_desk_attention_count()
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select count(*)::int into v_count
  from public.threads t
  where t.channel = 'whatsapp'
    and t.status = 'open'
    and t.desk_status is distinct from 'resolved'
    and (
      t.desk_status = 'needs_human'
      or (t.human_controlled and t.needs_reply)
    )
    and (t.assigned_to is null or t.assigned_to = auth.uid());

  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.admin_desk_attention_count() from public;
grant execute on function public.admin_desk_attention_count() to authenticated;

create or replace function public.admin_list_notifications(
  p_limit integer default 20,
  p_offset integer default 0,
  p_unread_only boolean default false,
  p_severity text default null,
  p_type text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_unread integer;
  v_attention integer;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select count(*)::int into v_unread
  from public.admin_notifications n
  left join public.admin_notification_reads r
    on r.notification_id = n.id
   and r.admin_id = auth.uid()
  where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
    and (n.expires_at is null or n.expires_at > timezone('utc', now()))
    and r.read_at is null;

  v_attention := public.admin_desk_attention_count();

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
  into v_items
  from (
    select
      n.id,
      n.type,
      n.severity,
      n.title,
      n.body,
      n.entity_type as "entityType",
      n.entity_id as "entityId",
      n.deep_link as "deepLink",
      n.created_at as "createdAt",
      r.read_at as "readAt"
    from public.admin_notifications n
    left join public.admin_notification_reads r
      on r.notification_id = n.id
     and r.admin_id = auth.uid()
    where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
      and (n.expires_at is null or n.expires_at > timezone('utc', now()))
      and (not coalesce(p_unread_only, false) or r.read_at is null)
      and (nullif(trim(coalesce(p_severity, '')), '') is null or n.severity = p_severity)
      and (nullif(trim(coalesce(p_type, '')), '') is null or n.type = p_type)
    order by n.created_at desc
    limit v_limit
    offset v_offset
  ) x;

  return jsonb_build_object(
    'ok', true,
    'unread', coalesce(v_unread, 0),
    'attention', coalesce(v_attention, 0),
    'items', v_items
  );
end;
$$;

revoke all on function public.admin_list_notifications(integer, integer, boolean, text, text) from public;
grant execute on function public.admin_list_notifications(integer, integer, boolean, text, text) to authenticated;

create or replace function public.admin_mark_notification_read(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_visible boolean;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
  into v_visible
  from public.admin_notifications n
  where n.id = p_id;

  if not coalesce(v_visible, false) then
    raise exception 'notification_not_found';
  end if;

  insert into public.admin_notification_reads (notification_id, admin_id, read_at)
  values (p_id, auth.uid(), timezone('utc', now()))
  on conflict (notification_id, admin_id) do update
    set read_at = coalesce(public.admin_notification_reads.read_at, excluded.read_at);

  perform public.admin_write_audit(
    'notification_read',
    'admin_notifications',
    p_id::text,
    jsonb_build_object('notification_id', p_id)
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.admin_mark_notification_read(uuid) from public;
grant execute on function public.admin_mark_notification_read(uuid) to authenticated;

create or replace function public.admin_mark_all_notifications_read()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  insert into public.admin_notification_reads (notification_id, admin_id, read_at)
  select n.id, auth.uid(), timezone('utc', now())
  from public.admin_notifications n
  left join public.admin_notification_reads r
    on r.notification_id = n.id
   and r.admin_id = auth.uid()
  where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
    and (n.expires_at is null or n.expires_at > timezone('utc', now()))
    and r.read_at is null
  on conflict (notification_id, admin_id) do update
    set read_at = coalesce(public.admin_notification_reads.read_at, excluded.read_at);

  get diagnostics v_count = row_count;

  perform public.admin_write_audit(
    'notification_read_all',
    'admin_notifications',
    '',
    jsonb_build_object('count', v_count)
  );

  return jsonb_build_object('ok', true, 'count', v_count);
end;
$$;

revoke all on function public.admin_mark_all_notifications_read() from public;
grant execute on function public.admin_mark_all_notifications_read() to authenticated;

-- ---------------------------------------------------------------------------
-- Desk settings + sound prefs
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_desk_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row public.desk_settings%rowtype;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select * into v_row from public.desk_settings where id = 1;
  if not found then
    return jsonb_build_object(
      'timezone', 'Africa/Lagos',
      'businessHours', '{}'::jsonb,
      'awayMessage', 'Thanks for messaging AskAlert. A team member will reply at {{next_open}}.',
      'slaWarnMinutes', 5,
      'slaBreachMinutes', 15,
      'operationsEmail', null,
      'escalationEnabled', true,
      'updatedAt', null
    );
  end if;

  return jsonb_build_object(
    'timezone', v_row.timezone,
    'businessHours', v_row.business_hours,
    'awayMessage', v_row.away_message,
    'slaWarnMinutes', v_row.sla_warn_minutes,
    'slaBreachMinutes', v_row.sla_breach_minutes,
    'operationsEmail', v_row.operations_email,
    'escalationEnabled', v_row.escalation_enabled,
    'updatedAt', v_row.updated_at
  );
end;
$$;

revoke all on function public.admin_get_desk_settings() from public;
grant execute on function public.admin_get_desk_settings() to authenticated;

create or replace function public.admin_save_desk_settings(
  p_timezone text,
  p_business_hours jsonb,
  p_away_message text,
  p_sla_warn_minutes integer,
  p_sla_breach_minutes integer,
  p_operations_email text,
  p_escalation_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tz text := trim(coalesce(p_timezone, ''));
  v_email text := nullif(trim(coalesce(p_operations_email, '')), '');
  v_away text := trim(coalesce(p_away_message, ''));
begin
  perform public.desk_assert_can_mutate();

  if v_tz = '' or not exists (select 1 from pg_timezone_names where name = v_tz) then
    raise exception 'invalid_timezone';
  end if;
  if not public.desk_hours_valid(p_business_hours) then
    raise exception 'invalid_business_hours';
  end if;
  if char_length(v_away) < 1 or char_length(v_away) > 500 then
    raise exception 'invalid_away_message';
  end if;
  if p_sla_warn_minutes is null or p_sla_breach_minutes is null
     or p_sla_warn_minutes < 1
     or p_sla_breach_minutes <= p_sla_warn_minutes
     or p_sla_breach_minutes > 1440 then
    raise exception 'invalid_sla';
  end if;
  if v_email is not null and v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'invalid_email';
  end if;

  update public.desk_settings
  set
    timezone = v_tz,
    business_hours = p_business_hours,
    away_message = v_away,
    sla_warn_minutes = p_sla_warn_minutes,
    sla_breach_minutes = p_sla_breach_minutes,
    operations_email = v_email,
    escalation_enabled = coalesce(p_escalation_enabled, true),
    updated_at = timezone('utc', now())
  where id = 1;

  perform public.admin_write_audit(
    'desk_settings_update',
    'desk_settings',
    '',
    jsonb_build_object(
      'timezone', v_tz,
      'sla_warn_minutes', p_sla_warn_minutes,
      'sla_breach_minutes', p_sla_breach_minutes,
      'escalation_enabled', coalesce(p_escalation_enabled, true),
      'has_operations_email', v_email is not null
    )
  );

  return public.admin_get_desk_settings();
end;
$$;

revoke all on function public.admin_save_desk_settings(text, jsonb, text, integer, integer, text, boolean) from public;
grant execute on function public.admin_save_desk_settings(text, jsonb, text, integer, integer, text, boolean) to authenticated;

create or replace function public.admin_get_sound_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row public.admin_sound_settings%rowtype;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select * into v_row
  from public.admin_sound_settings
  where admin_id = auth.uid();

  if not found then
    return jsonb_build_object(
      'soundEnabled', true,
      'volume', 0.70,
      'playWhenHidden', true
    );
  end if;

  return jsonb_build_object(
    'soundEnabled', v_row.sound_enabled,
    'volume', v_row.volume,
    'playWhenHidden', v_row.play_when_hidden
  );
end;
$$;

revoke all on function public.admin_get_sound_settings() from public;
grant execute on function public.admin_get_sound_settings() to authenticated;

create or replace function public.admin_save_sound_settings(
  p_sound_enabled boolean,
  p_volume numeric,
  p_play_when_hidden boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_volume numeric := round(least(greatest(coalesce(p_volume, 0.7), 0), 1), 2);
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  insert into public.admin_sound_settings (admin_id, sound_enabled, volume, play_when_hidden)
  values (auth.uid(), coalesce(p_sound_enabled, true), v_volume, coalesce(p_play_when_hidden, true))
  on conflict (admin_id) do update
    set sound_enabled = excluded.sound_enabled,
        volume = excluded.volume,
        play_when_hidden = excluded.play_when_hidden,
        updated_at = timezone('utc', now());

  perform public.admin_write_audit(
    'sound_settings_update',
    'admin_sound_settings',
    auth.uid()::text,
    jsonb_build_object(
      'sound_enabled', coalesce(p_sound_enabled, true),
      'volume', v_volume,
      'play_when_hidden', coalesce(p_play_when_hidden, true)
    )
  );

  return public.admin_get_sound_settings();
end;
$$;

revoke all on function public.admin_save_sound_settings(boolean, numeric, boolean) from public;
grant execute on function public.admin_save_sound_settings(boolean, numeric, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- SLA, away message, digest. Called from process-jobs and pg_cron.
-- Escalation pauses outside business hours, and while a thread is assigned
-- and an admin has already replied after the buyer last wrote.
-- ---------------------------------------------------------------------------
create or replace function public.desk_check_sla()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.desk_settings%rowtype;
  v_open boolean;
  v_label text;
  v_warn integer := 0;
  v_breach integer := 0;
  v_away integer := 0;
  v_waiting integer := 0;
  v_bucket bigint;
  rec record;
  v_paused boolean;
  v_wait_min numeric;
  v_anchor_epoch bigint;
  v_text text;
  v_window_open boolean;
  v_away_id uuid;
begin
  select * into v_settings from public.desk_settings where id = 1;
  if not found then
    insert into public.desk_settings (id) values (1) returning * into v_settings;
  end if;

  v_open := public.desk_is_open(timezone('utc', now()), v_settings.timezone, v_settings.business_hours);
  v_label := public.desk_next_opening_label(timezone('utc', now()), v_settings.timezone, v_settings.business_hours);
  v_bucket := floor(extract(epoch from timezone('utc', now())) / 86400)::bigint;

  for rec in
    select
      t.id,
      t.whatsapp_identity_id,
      t.assigned_to,
      t.last_inbound_at,
      coalesce(t.last_inbound_at, t.human_controlled_at, t.updated_at) as anchor
    from public.threads t
    where t.channel = 'whatsapp'
      and t.status = 'open'
      and t.desk_status is distinct from 'resolved'
      and (
        t.desk_status = 'needs_human'
        or (t.human_controlled and t.needs_reply)
      )
    order by coalesce(t.last_inbound_at, t.human_controlled_at, t.updated_at) asc
    limit 200
  loop
    begin
      v_waiting := v_waiting + 1;
      v_away_id := null;
      v_paused := false;
      if rec.assigned_to is not null and exists (
        select 1
        from public.messages m
        where m.thread_id = rec.id
          and m.sender_role = 'admin'
          and m.direction = 'out'
          and coalesce(m.is_internal, false) = false
          and m.created_at >= rec.anchor
      ) then
        v_paused := true;
      end if;

      if v_open and v_settings.escalation_enabled and not v_paused then
        v_wait_min := extract(epoch from (timezone('utc', now()) - rec.anchor)) / 60.0;
        v_anchor_epoch := floor(extract(epoch from rec.anchor))::bigint;
        if v_wait_min >= v_settings.sla_warn_minutes then
          perform public.notify_admins(
            p_type => 'sla_warning',
            p_title => 'A buyer is still waiting',
            p_body => 'A human request has waited about ' || floor(v_wait_min)::text || ' minutes.',
            p_entity_type => 'thread',
            p_entity_id => rec.id::text,
            p_deep_link => '/whatsapp?thread=' || rec.id::text,
            p_dedupe_key => 'sla_warning:' || rec.id::text || ':' || v_anchor_epoch::text,
            p_audience => 'all',
            p_severity => 'warn'
          );
          v_warn := v_warn + 1;
        end if;
        if v_wait_min >= v_settings.sla_breach_minutes then
          perform public.notify_admins(
            p_type => 'sla_breach',
            p_title => 'Waiting time breached',
            p_body => 'A human request has waited about ' || floor(v_wait_min)::text || ' minutes. Please reply.',
            p_entity_type => 'thread',
            p_entity_id => rec.id::text,
            p_deep_link => '/whatsapp?thread=' || rec.id::text,
            p_dedupe_key => 'sla_breach:' || rec.id::text || ':' || v_anchor_epoch::text,
            p_audience => 'all',
            p_severity => 'critical'
          );
          v_breach := v_breach + 1;
          if v_settings.operations_email is not null then
            insert into public.desk_escalation_emails (thread_id, dedupe_key, to_email, subject, body)
            values (
              rec.id,
              'sla_breach_email:' || rec.id::text || ':' || v_anchor_epoch::text,
              v_settings.operations_email,
              'AskAlert desk: a buyer is still waiting',
              public.desk_mask_text(
                'A buyer has been waiting about ' || floor(v_wait_min)::text
                || ' minutes for a person. Open the admin desk thread '
                || rec.id::text || '.'
              )
            )
            on conflict (dedupe_key) do nothing;
          end if;
        end if;
      elsif not v_open then
        v_window_open := rec.last_inbound_at is not null
          and rec.last_inbound_at > timezone('utc', now()) - interval '23 hours 55 minutes';
        if v_window_open and rec.whatsapp_identity_id is not null and exists (
          select 1
          from public.whatsapp_identities i
          where i.id = rec.whatsapp_identity_id
            and i.opted_out_at is null
            and coalesce(i.blocked, false) = false
            and coalesce(i.unreachable, false) = false
        ) then
          insert into public.desk_away_sends (thread_id, window_bucket)
          values (rec.id, v_bucket)
          on conflict (thread_id, window_bucket) do nothing
          returning id into v_away_id;

          if v_away_id is not null then
            v_text := replace(v_settings.away_message, '{{next_open}}', v_label);
            if position('{{next_open}}' in v_settings.away_message) = 0
               and position(v_label in v_text) = 0 then
              v_text := left(v_text || ' A team member will reply at ' || v_label || '.', 1000);
            end if;
            v_text := left(public.desk_mask_text(v_text), 1000);
            if v_text = '' then
              v_text := 'Thanks for messaging AskAlert. A team member will reply at ' || v_label || '.';
            end if;

            insert into public.whatsapp_outbox (
              identity_id, thread_id, idempotency_key, payload, status
            )
            values (
              rec.whatsapp_identity_id,
              rec.id,
              'away:' || rec.id::text || ':' || v_bucket::text,
              jsonb_build_object('kind', 'text', 'body', v_text),
              'queued'
            )
            on conflict (idempotency_key) do nothing;
            v_away := v_away + 1;
          end if;
        end if;
      end if;
    exception
      when others then
        null;
    end;
  end loop;

  if not v_open and v_waiting > 0 then
    begin
      perform public.notify_admins(
        p_type => 'morning_digest',
        p_title => 'Morning desk digest',
        p_body => v_waiting::text || ' conversation(s) are waiting until ' || v_label || '.',
        p_entity_type => 'desk',
        p_entity_id => null,
        p_deep_link => '/whatsapp',
        p_dedupe_key => 'morning_digest:' || to_char(timezone(v_settings.timezone, now()), 'YYYY-MM-DD'),
        p_audience => 'all',
        p_severity => 'info',
        p_expires_at => timezone('utc', now()) + interval '36 hours'
      );
    exception
      when others then
        begin
          perform public.notify_admins(
            p_type => 'morning_digest',
            p_title => 'Morning desk digest',
            p_body => v_waiting::text || ' conversation(s) are waiting until ' || v_label || '.',
            p_entity_type => 'desk',
            p_entity_id => null,
            p_deep_link => '/whatsapp',
            p_dedupe_key => 'morning_digest:' || to_char(timezone('Africa/Lagos', now()), 'YYYY-MM-DD'),
            p_audience => 'all',
            p_severity => 'info',
            p_expires_at => timezone('utc', now()) + interval '36 hours'
          );
        exception
          when others then
            null;
        end;
    end;
  end if;

  -- Recent dead letters and template problems. De-dupe keeps this quiet.
  begin
  perform public.notify_admins(
    p_type => 'dead_letter_alert',
    p_title => 'A background job needs attention',
    p_body => 'Error ' || left(coalesce(d.error_code, 'unknown'), 40) || '. Check the operations queue.',
    p_entity_type => 'job_dead_letter',
    p_entity_id => d.id::text,
    p_deep_link => '/audit',
    p_dedupe_key => 'dead_letter:' || d.id::text,
    p_audience => 'all',
    p_severity => 'critical'
  )
  from (
    select id, error_code
    from public.job_dead_letters
    where created_at > timezone('utc', now()) - interval '24 hours'
    order by created_at desc
    limit 20
  ) d;

  perform public.notify_admins(
    p_type => 'template_failed',
    p_title => 'WhatsApp template needs attention',
    p_body => 'Template ' || t.name || ' is ' || t.status || '.',
    p_entity_type => 'whatsapp_template',
    p_entity_id => t.id::text,
    p_deep_link => '/templates',
    p_dedupe_key => 'template:' || t.name || ':' || t.language_code || ':' || t.status,
    p_audience => 'all',
    p_severity => 'warn'
  )
  from (
    select id, name, language_code, status
    from public.whatsapp_templates
    where status in ('rejected', 'paused', 'disabled')
    limit 20
  ) t;

  perform public.notify_admins(
    p_type => 'token_or_quality_alert',
    p_title => 'WhatsApp send token needs attention',
    p_body => 'Recent sends failed with code ' || left(o.error_code, 40) || '.',
    p_entity_type => 'whatsapp_outbox',
    p_entity_id => null,
    p_deep_link => '/whatsapp',
    p_dedupe_key => 'token:' || o.error_code || ':' || to_char(timezone('utc', now()), 'YYYY-MM-DD'),
    p_audience => 'all',
    p_severity => 'critical'
  )
  from (
    select distinct error_code
    from public.whatsapp_outbox
    where status = 'failed'
      and created_at > timezone('utc', now()) - interval '24 hours'
      and error_code in ('190', '131031', '10', '200')
    limit 10
  ) o;
  exception
    when others then
      null;
  end;

  return jsonb_build_object(
    'ok', true,
    'open', v_open,
    'waiting', v_waiting,
    'warnings', v_warn,
    'breaches', v_breach,
    'awaySent', v_away,
    'nextOpen', v_label
  );
end;
$$;

revoke all on function public.desk_check_sla() from public;
grant execute on function public.desk_check_sla() to service_role;

create or replace function public.desk_pending_escalation_emails()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'not_authorised';
  end if;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
  into v_rows
  from (
    select id, to_email as "toEmail", subject, body
    from public.desk_escalation_emails
    where status = 'queued'
    order by created_at asc
    limit 10
  ) x;

  return v_rows;
end;
$$;

revoke all on function public.desk_pending_escalation_emails() from public;
grant execute on function public.desk_pending_escalation_emails() to service_role;

create or replace function public.desk_mark_escalation_sent(
  p_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text := case when p_status = 'sent' then 'sent' else 'skipped' end;
  v_thread uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'not_authorised';
  end if;

  update public.desk_escalation_emails
  set status = v_status,
      sent_at = timezone('utc', now())
  where id = p_id
    and status = 'queued'
  returning thread_id into v_thread;

  if found then
    perform public.admin_write_audit(
      'desk_escalation_email',
      'desk_escalation_emails',
      p_id::text,
      jsonb_build_object('status', v_status, 'thread_id', v_thread)
    );
  end if;

  return jsonb_build_object('ok', true, 'status', v_status);
end;
$$;

revoke all on function public.desk_mark_escalation_sent(uuid, text) from public;
grant execute on function public.desk_mark_escalation_sent(uuid, text) to service_role;

-- Cron runs the SQL check every minute. process-jobs also calls it so emails send.
do $outer$
begin
  perform cron.unschedule(jobid)
  from cron.job
  where jobname = 'askalert-desk-sla-every-minute';
exception
  when others then
    null;
end;
$outer$;

do $outer$
begin
  perform cron.schedule(
    'askalert-desk-sla-every-minute',
    '* * * * *',
    $job$select public.desk_check_sla();$job$
  );
exception
  when others then
    raise notice 'pg_cron desk sla schedule skipped: %', sqlerrm;
end;
$outer$;
