-- Fix two bugs in notify() and admin_reset_usage:
-- 1. notify(): {{mode}} token was not replaced (explicit replacement was lost in p120q rewrite)
-- 2. admin_reset_usage: array_length(empty_array, 1) returns NULL, not 0 — use cardinality()
-- Down: supabase/rollbacks/20260406000010_notify_mode_token_empty_meters_p120r4.down.sql

-- ---------------------------------------------------------------------------
-- 1. notify() — restore explicit {{mode}} replacement after params loop.
-- ---------------------------------------------------------------------------
create or replace function public.notify(
  p_user_id    text,
  p_mode       text,
  p_event_key  text,
  p_params     jsonb  default '{}'::jsonb,
  p_deep_link  text   default null,
  p_dedupe_key text   default null,
  p_id         text   default null,
  p_tx_ref     text   default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tmpl   public.notification_templates%rowtype;
  v_title  text;
  v_body   text;
  v_url    text;
  v_id     uuid;
  v_key    text;
  v_val    text;
  v_mode   text;
  v_secret text;
begin
  v_mode := coalesce(nullif(trim(p_mode), ''), 'buyer');

  if p_dedupe_key is not null then
    select id into v_id
      from public.notifications
     where dedupe_key = p_dedupe_key
     limit 1;
    if found then
      return v_id;
    end if;
  end if;

  select * into v_tmpl
    from public.notification_templates
   where event_key = p_event_key;

  if not found then
    raise exception 'notify: unknown event_key "%"', p_event_key using errcode = '22023';
  end if;

  v_title := v_tmpl.title_tmpl;
  v_body  := v_tmpl.body_tmpl;

  -- Replace {{mode}} with the display mode string first.
  v_title := replace(v_title, '{{mode}}', v_mode);
  v_body  := replace(v_body,  '{{mode}}', v_mode);

  -- Replace each caller-supplied param token.
  for v_key, v_val in
    select key, value from jsonb_each_text(coalesce(p_params, '{}'::jsonb))
  loop
    v_title := replace(v_title, '{{' || v_key || '}}', coalesce(v_val, ''));
    v_body  := replace(v_body,  '{{' || v_key || '}}', coalesce(v_val, ''));
  end loop;

  if p_deep_link is not null then
    v_url := p_deep_link;
  elsif v_tmpl.deep_link = 'mode:plan' then
    v_url := case when v_mode = 'vendor' then '/vendor/plan/' else '/app/plan/' end;
  elsif v_tmpl.deep_link = 'mode:credits' then
    v_url := case when v_mode = 'vendor' then '/vendor/credits/' else '/app/credits/' end;
  elsif v_tmpl.deep_link = 'mode:help' then
    v_url := '/app/help/';
  elsif v_tmpl.deep_link is not null and v_tmpl.deep_link not like 'mode:%' then
    v_url := v_tmpl.deep_link;
  else
    v_url := public.resolve_deep_link(p_event_key, v_mode, p_id, p_tx_ref);
  end if;

  insert into public.notifications
    (user_id, event_type, title, body, url, data, mode, dedupe_key)
  values
    (p_user_id, p_event_key, v_title, v_body, v_url,
     coalesce(p_params, '{}'::jsonb),
     v_mode,
     p_dedupe_key)
  returning id into v_id;

  if v_tmpl.channels ? 'push' then
    begin
      v_secret := current_setting('app.cron_secret', true);
      perform pg_net.http_post(
        url     := rtrim(current_setting('app.supabase_url', true), '/') || '/functions/v1/send-push',
        headers := jsonb_build_object(
          'content-type',           'application/json',
          'x-askalert-cron-secret', coalesce(v_secret, '')
        ),
        body    := jsonb_build_object('notificationId', v_id)
      );
    exception when others then
      null;
    end;
  end if;

  return v_id;
end;
$$;

revoke all on function public.notify(text, text, text, jsonb, text, text, text, text) from public, anon;
grant execute on function public.notify(text, text, text, jsonb, text, text, text, text) to service_role, authenticated;

-- ---------------------------------------------------------------------------
-- 2. admin_reset_usage — use cardinality() instead of array_length() for
--    empty-array detection (array_length('{}', 1) returns NULL, not 0).
-- ---------------------------------------------------------------------------
create or replace function public.admin_reset_usage(
  p_user_id uuid,
  p_mode    text,
  p_meters  text[] default null,
  p_reason  text   default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted   integer := 0;
  v_wa_reset  integer := 0;
  v_period    timestamptz := date_trunc('month', timezone('utc', now()));

  v_buyer_meters   constant text[] := array[
    'request','relay_message','assist_suggestion','ai_suggestion',
    'autopilot_session','lead_alert','chat_message','ai_call','stt_minute',
    'wa_service','wa_template'
  ];
  v_vendor_meters  constant text[] := array[
    'chat_message','lead_alert','ai_call','stt_minute',
    'relay_message','assist_suggestion','ai_suggestion','autopilot_session'
  ];

  v_meter_map jsonb := '{
    "request":           ["request"],
    "relay_message":     ["relay_message"],
    "chat":              ["relay_message","wa_service","wa_template"],
    "assist_suggestion": ["assist_suggestion","ai_suggestion"],
    "autopilot":         ["autopilot_session"],
    "whatsapp_free_asks":["whatsapp_free_asks"],
    "lead_alert":        ["lead_alert"],
    "chat_message":      ["chat_message"],
    "ai_call":           ["ai_call"],
    "stt":               ["stt_minute"]
  }'::jsonb;

  v_types_to_delete text[];
  v_m               text;
  v_arr             jsonb;
  v_meters_label    text;
  v_notif_id        uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- Use cardinality(): array_length('{}', 1) returns NULL, not 0.
  if p_meters is not null and cardinality(p_meters) = 0 then
    raise exception 'meters_empty' using errcode = '22023';
  end if;

  perform public.assert_vendor_active(p_user_id, p_mode);

  v_types_to_delete := '{}';

  if p_meters is null then
    v_types_to_delete := case
      when p_mode = 'buyer' then v_buyer_meters
      else v_vendor_meters
    end;
    v_meters_label := 'All your usage meters were refreshed.';
  else
    foreach v_m in array p_meters loop
      v_arr := v_meter_map -> v_m;
      if v_arr is not null then
        select array_agg(distinct t)
          into v_types_to_delete
          from (
            select unnest(v_types_to_delete)
            union
            select jsonb_array_elements_text(v_arr)
          ) as t(t);
      end if;
    end loop;
    v_meters_label := 'Refreshed: ' || array_to_string(p_meters, ', ') || '.';
  end if;

  if array_length(v_types_to_delete, 1) > 0 then
    delete from public.usage_events u
     where u.user_id = p_user_id
       and coalesce(u.mode, p_mode) = p_mode
       and u.type = any(v_types_to_delete)
       and u.created_at >= v_period;
    get diagnostics v_deleted = row_count;
  end if;

  if p_meters is null
     or 'whatsapp_free_asks' = any(p_meters)
     or 'request' = any(p_meters) then
    update public.whatsapp_identities wi
       set free_requests_used = 0
     where wi.user_id = p_user_id
       and coalesce(wi.free_requests_used, 0) > 0;
    get diagnostics v_wa_reset = row_count;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'admin.reset_usage',
    'usage_events',
    p_user_id,
    jsonb_build_object(
      'mode', p_mode,
      'meters', coalesce(p_meters, array['all']),
      'types_deleted', v_types_to_delete,
      'deleted', v_deleted,
      'whatsapp_free_reset', v_wa_reset,
      'reason', left(trim(p_reason), 500)
    )
  );

  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.reset_usage',
    p_params     := jsonb_build_object('meters_label', v_meters_label),
    p_dedupe_key := 'admin.reset_usage:' || p_user_id::text || ':' || p_mode || ':' ||
                    to_char(timezone('utc', now()), 'YYYY-MM-DD')
  );

  return jsonb_build_object(
    'ok', true,
    'deleted', v_deleted,
    'whatsapp_free_reset', v_wa_reset,
    'mode', p_mode,
    'meters', coalesce(p_meters, array['all']),
    'notification_id', v_notif_id
  );
end;
$$;

revoke all on function public.admin_reset_usage(uuid, text, text[], text) from public, anon;
grant execute on function public.admin_reset_usage(uuid, text, text[], text) to authenticated;
