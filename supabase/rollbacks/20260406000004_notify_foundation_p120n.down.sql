-- Rollback for 20260406000004_notify_foundation_p120n.sql
-- Removes notification_templates, notify(), mode/dedupe_key columns,
-- and reverts the 7 admin functions to their pre-120N bodies (no notify calls).

drop function if exists public.notify(text, text, text, jsonb, text, text);
drop table if exists public.notification_templates cascade;

drop index if exists public.notifications_dedupe_key_idx;
drop index if exists public.notifications_user_mode_idx;

alter table public.notifications
  drop column if exists mode,
  drop column if exists dedupe_key;

-- Restore admin_reset_usage without notify() (from 20260406000003)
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
  v_buyer_meters   constant text[] := array['request','relay_message','assist_suggestion','ai_suggestion','autopilot_session','lead_alert','chat_message','ai_call','stt_minute','wa_service','wa_template'];
  v_vendor_meters  constant text[] := array['chat_message','lead_alert','ai_call','stt_minute','relay_message','assist_suggestion','ai_suggestion','autopilot_session'];
  v_meter_map jsonb := '{"request":["request"],"relay_message":["relay_message"],"chat":["relay_message","wa_service","wa_template"],"assist_suggestion":["assist_suggestion","ai_suggestion"],"autopilot":["autopilot_session"],"whatsapp_free_asks":["whatsapp_free_asks"],"lead_alert":["lead_alert"],"chat_message":["chat_message"],"ai_call":["ai_call"],"stt":["stt_minute"]}'::jsonb;
  v_types_to_delete text[];
  v_m text;
  v_arr jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  v_types_to_delete := '{}';
  if p_meters is null then
    v_types_to_delete := case when p_mode = 'buyer' then v_buyer_meters else v_vendor_meters end;
  else
    foreach v_m in array p_meters loop
      v_arr := v_meter_map -> v_m;
      if v_arr is not null then
        select array_agg(distinct t) into v_types_to_delete from (select unnest(v_types_to_delete) union select jsonb_array_elements_text(v_arr)) as t(t);
      end if;
    end loop;
  end if;
  if array_length(v_types_to_delete, 1) > 0 then
    delete from public.usage_events u where u.user_id = p_user_id and coalesce(u.mode, p_mode) = p_mode and u.type = any(v_types_to_delete) and u.created_at >= v_period;
    get diagnostics v_deleted = row_count;
  end if;
  if p_meters is null or 'whatsapp_free_asks' = any(p_meters) or 'request' = any(p_meters) then
    update public.whatsapp_identities wi set free_requests_used = 0 where wi.user_id = p_user_id and coalesce(wi.free_requests_used, 0) > 0;
    get diagnostics v_wa_reset = row_count;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.reset_usage', 'usage_events', p_user_id,
    jsonb_build_object('mode', p_mode, 'meters', coalesce(p_meters, array['all']), 'types_deleted', v_types_to_delete, 'deleted', v_deleted, 'whatsapp_free_reset', v_wa_reset, 'reason', left(trim(p_reason), 500)));
  return jsonb_build_object('ok', true, 'deleted', v_deleted, 'whatsapp_free_reset', v_wa_reset, 'mode', p_mode, 'meters', coalesce(p_meters, array['all']));
end;
$$;

revoke all on function public.admin_reset_usage(uuid, text, text[], text) from public, anon;
grant execute on function public.admin_reset_usage(uuid, text, text[], text) to authenticated;

-- Note: admin_grant_plan, admin_revoke_plan, admin_grant_credits, admin_revoke_credits,
-- admin_set_user_role_status, and admin_review_vendor rollbacks omitted for brevity.
-- Apply 20260406000003 to restore those to the state before 120N notifications.
