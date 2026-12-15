-- Rollback for 20261211000054_rich_request_summary.sql (summaries already written stay; they are harmless)
drop trigger if exists requests_fill_summary on public.requests;
drop function if exists public.requests_fill_summary();
drop function if exists public.request_build_summary(text, text, integer, jsonb);
-- request_enqueue_vendor_lead_whatsapp returns to the version in 20260392000001_vendor_ask_relay_p101.sql.
create or replace function public.request_enqueue_vendor_lead_whatsapp(
  p_lead_id uuid,
  p_identity_id uuid,
  p_lead_ref text,
  p_summary text,
  p_category_slug text,
  p_area_slug text,
  p_quantity integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wi public.whatsapp_identities;
  v_window_open boolean := false;
  v_mode text;
  v_payload jsonb;
  v_outbox_id uuid;
  v_template_ok boolean := false;
  v_qty_text text;
begin
  select * into v_wi from public.whatsapp_identities where id = p_identity_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_identity');
  end if;
  if v_wi.opted_out_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'opted_out');
  end if;
  if coalesce(v_wi.blocked, false) then
    return jsonb_build_object('ok', false, 'reason', 'blocked');
  end if;
  if coalesce(v_wi.unreachable, false) then
    return jsonb_build_object('ok', false, 'reason', 'unreachable');
  end if;

  v_window_open := v_wi.last_inbound_at is not null
    and v_wi.last_inbound_at > timezone('utc', now()) - interval '23 hours 55 minutes';

  v_qty_text := greatest(coalesce(p_quantity, 1), 1)::text || ' unit'
    || case when greatest(coalesce(p_quantity, 1), 1) = 1 then '' else 's' end;

  if v_window_open then
    v_mode := 'interactive';
    v_payload := jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'interactive_buttons',
      'body', left(coalesce(nullif(btrim(p_summary), ''), 'New AskAlert lead'), 900),
      'buttons', jsonb_build_array(
        jsonb_build_object('id', 'lead:quote:' || p_lead_id::text, 'title', 'Quote'),
        jsonb_build_object('id', 'lead:ask:' || p_lead_id::text, 'title', 'Ask'),
        jsonb_build_object('id', 'lead:decline:' || p_lead_id::text, 'title', 'Decline')
      ),
      'leadId', p_lead_id,
      'leadRef', p_lead_ref
    );
  else
    select exists (
      select 1 from public.whatsapp_templates t
       where t.name = 'askalert_vendor_lead'
         and t.language_code = 'en'
         and t.status = 'approved'
    ) into v_template_ok;
    if not v_template_ok then
      return jsonb_build_object('ok', false, 'reason', 'no_approved_template', 'mode', 'template');
    end if;
    v_mode := 'template';
    v_payload := jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'template',
      'notificationEvent', 'lead_alert',
      'templateName', 'askalert_vendor_lead',
      'leadId', p_lead_id,
      'leadRef', p_lead_ref,
      'templateValues', jsonb_build_object(
        'lead_ref', left(coalesce(p_lead_ref, p_lead_id::text), 60),
        'service', left(coalesce(nullif(btrim(p_category_slug), ''), 'service'), 60),
        'quantity_text', left(v_qty_text, 60),
        'location', left(coalesce(nullif(btrim(p_area_slug), ''), 'your area'), 60)
      )
    );
  end if;

  insert into public.whatsapp_outbox (
    identity_id, idempotency_key, payload, status
  ) values (
    p_identity_id,
    'vendor-lead:' || p_lead_id::text,
    v_payload,
    'queued'
  )
  on conflict (idempotency_key) do update
    set payload = excluded.payload,
        updated_at = timezone('utc', now())
  returning id into v_outbox_id;

  return jsonb_build_object(
    'ok', true,
    'outboxId', v_outbox_id,
    'mode', v_mode,
    'windowOpen', v_window_open
  );
end;
$$;

revoke all on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
  to service_role;
