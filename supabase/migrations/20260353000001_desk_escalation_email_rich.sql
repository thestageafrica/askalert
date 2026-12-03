-- Enrich queued ops escalation emails with buyer identity for branded HTML sends.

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
    select
      e.id,
      e.thread_id as "threadId",
      e.to_email as "toEmail",
      e.subject,
      e.body,
      right(regexp_replace(coalesce(wi.phone_e164, ''), '\D', '', 'g'), 4) as "phoneLast4",
      coalesce(nullif(trim(wi.wa_profile_name), ''), 'Buyer') as "profileName",
      coalesce(th.request_id::text, '') as "requestId",
      coalesce(th.desk_status, '') as "deskStatus",
      (
        select left(public.desk_mask_text(coalesce(m.body, '')), 80)
        from public.messages m
        where m.thread_id = e.thread_id
          and coalesce(m.is_internal, false) = false
          and m.direction = 'in'
        order by m.seq desc
        limit 1
      ) as "lastInboundPreview"
    from public.desk_escalation_emails e
    join public.threads th on th.id = e.thread_id
    left join public.whatsapp_identities wi on wi.id = th.whatsapp_identity_id
    where e.status = 'queued'
    order by e.created_at asc
    limit 10
  ) x;

  return v_rows;
end;
$$;

revoke all on function public.desk_pending_escalation_emails() from public;
grant execute on function public.desk_pending_escalation_emails() to service_role;
