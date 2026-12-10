-- Production fix: 20261210000005 accidentally recreated the 6-arg notify()
-- overload, which conflicts with the 8-arg form ("function is not unique").
-- Drop the 6-arg overload and keep a single 8-arg notify with mode-aware URLs.
-- Down: supabase/rollbacks/20261210000006_fix_notify_mode_paths.down.sql

drop function if exists public.notify(text, text, text, jsonb, text, text);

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

  v_title := replace(v_title, '{{mode}}', v_mode);
  v_body  := replace(v_body,  '{{mode}}', v_mode);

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
    v_url := case when v_mode = 'vendor' then '/vendor/help/' else '/app/help/' end;
  elsif v_tmpl.deep_link is not null and v_tmpl.deep_link not like 'mode:%' then
    v_url := v_tmpl.deep_link;
  else
    v_url := public.resolve_deep_link(p_event_key, v_mode, p_id, p_tx_ref);
  end if;

  if v_mode = 'vendor' then
    if v_url is null or v_url = '' then
      v_url := '/vendor/';
    elsif v_url like '/app/%' then
      v_url := '/vendor/' || substr(v_url, length('/app/') + 1);
    elsif v_url = '/app' then
      v_url := '/vendor/';
    end if;
  elsif v_url is null or v_url = '' then
    v_url := '/app/';
  end if;

  insert into public.notifications
    (user_id, event_type, title, body, url, data, mode, dedupe_key)
  values
    (p_user_id, p_event_key, v_title, v_body, v_url,
     coalesce(p_params, '{}'::jsonb) || jsonb_build_object('mode', v_mode),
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
        body    := jsonb_build_object('notificationId', v_id, 'mode', v_mode)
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

do $$
declare v_count integer;
begin
  select count(*) into v_count
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'notify';
  if v_count <> 1 then
    raise exception 'notify() overload check: expected 1, found %', v_count;
  end if;
end;
$$;
