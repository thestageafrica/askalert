-- =============================================================================
-- One contact-leak filter for every form that passes text between a buyer and a vendor.
-- It works in the database, so it covers the app, WhatsApp and any later writer.
-- Hidden: email addresses, phone numbers (also written with dots, spaces or spelled out),
-- web links other than askalert.com, @handles and "call me" style invitations.
-- Chat already had a narrower filter; it now uses this one. Admin-only notes are not changed.
-- Down: supabase/rollbacks/20261211000034_contact_filter_on_every_form.down.sql
-- =============================================================================

create or replace function public.mask_contact_text(p_text text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  t text := p_text;
  d constant text := '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)';
begin
  if t is null or t = '' then
    return t;
  end if;
  t := public.redact_contact_text(t);
  -- Nigerian mobile numbers with dots or other separators between the digits.
  t := regexp_replace(t, '(\+?234|\m0)[ .()*_-]{0,3}[789](?:[ .()*_-]{0,3}[0-9]){9}', '[number hidden]', 'g');
  -- Numbers spelled out as words, seven or more in a row.
  t := regexp_replace(t, '\m' || d || '(?:[ .,-]*' || d || '){6,}\M', '[number hidden]', 'gi');
  -- Links, except AskAlert's own.
  t := regexp_replace(t, '(?:https?://|www\.)(?!(?:www\.|admin\.)?askalert\.com)[^\s<>"'']+', '[link hidden]', 'gi');
  t := regexp_replace(t, '\m(?!askalert\.com)(?:wa\.me|t\.me|bit\.ly|instagram\.com|facebook\.com|tiktok\.com)/[^\s<>"'']*', '[link hidden]', 'gi');
  -- Social handles.
  t := regexp_replace(t, '(^|[\s(])@[A-Za-z0-9._]{2,}', '\1[hidden]', 'g');
  t := regexp_replace(t, '\m(?:call|dm|text|whatsapp|ping|reach)\s*me\M', '[hidden]', 'gi');
  return t;
end;
$$;
revoke all on function public.mask_contact_text(text) from public, anon, authenticated;
grant execute on function public.mask_contact_text(text) to service_role;

-- Inside a json document only the values under these keys are free text; ids, dates and amounts stay.
create or replace function public.mask_contact_keys(p_json jsonb, p_text_key boolean default false)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_json is null then
    return null;
  end if;
  if jsonb_typeof(p_json) = 'string' then
    return case when p_text_key then to_jsonb(public.mask_contact_text(p_json #>> '{}')) else p_json end;
  end if;
  if jsonb_typeof(p_json) = 'array' then
    return coalesce((select jsonb_agg(public.mask_contact_keys(e.value, p_text_key) order by e.ordinality)
                       from jsonb_array_elements(p_json) with ordinality e), '[]'::jsonb);
  end if;
  if jsonb_typeof(p_json) = 'object' then
    return coalesce((select jsonb_object_agg(e.key, public.mask_contact_keys(e.value,
                        e.key in ('message', 'note', 'notes', 'conditions', 'reason', 'description', 'details',
                                  'label', 'name', 'title', 'summary', 'transcript', 'text', 'scope', 'comment')))
                       from jsonb_each(p_json) e), '{}'::jsonb);
  end if;
  return p_json;
end;
$$;
revoke all on function public.mask_contact_keys(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.mask_contact_keys(jsonb, boolean) to service_role;

-- Trigger arguments are the column names to clean.
create or replace function public.mask_contact_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   jsonb := to_jsonb(new);
  v_patch jsonb := '{}'::jsonb;
  v_col   text;
  v_val   jsonb;
begin
  foreach v_col in array tg_argv loop
    v_val := v_row -> v_col;
    if jsonb_typeof(v_val) = 'string' then
      v_patch := v_patch || jsonb_build_object(v_col, public.mask_contact_text(v_val #>> '{}'));
    elsif jsonb_typeof(v_val) in ('object', 'array') then
      v_patch := v_patch || jsonb_build_object(v_col, public.mask_contact_keys(v_val));
    end if;
  end loop;
  new := jsonb_populate_record(new, v_patch);
  return new;
end;
$$;
revoke all on function public.mask_contact_columns() from public, anon, authenticated;

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('quotes',                  'message,conditions,breakdown,withdrawn_reason'),
      ('quote_revisions',         'message,breakdown'),
      ('offers',                  'message'),
      ('requests',                'need_payload'),
      ('vendor_leads',            'payload,decline_reason'),
      ('vendor_rate_cards',       'notes'),
      ('reviews',                 'comment,vendor_reply'),
      ('booking_change_requests', 'summary'),
      ('booking_extra_work',      'reason'),
      ('booking_visit_changes',   'reason'),
      ('booking_events',          'meta'),
      ('bookings',                'schedule_note,job_inclusions,skip_inclusions'),
      ('claims',                  'summary')
    ) as x(table_name, cols)
  loop
    execute format('drop trigger if exists zz_mask_contact on public.%I', r.table_name);
    execute format(
      'create trigger zz_mask_contact before insert or update of %s on public.%I for each row execute function public.mask_contact_columns(%s)',
      r.cols, r.table_name,
      (select string_agg(quote_literal(c), ', ') from unnest(string_to_array(r.cols, ',')) c));
  end loop;
end;
$$;

create or replace function public.conversation_hub_mask_body(p_body text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'body', public.mask_contact_text(p_body),
    'filtered', public.mask_contact_text(p_body) is distinct from coalesce(p_body, '')
  );
$$;
