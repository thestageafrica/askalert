-- A number with no account is offered one: claim links last 7 days, and a saved request brings at most one
-- reminder after 24 hours and one after 72 hours, never between 21:00 and 07:00 in Lagos.

insert into public.app_settings (key, value) values ('whatsapp.claim_link_days', '{"days": 7}'::jsonb) on conflict (key) do nothing;

alter table public.whatsapp_identities
  add column if not exists account_reminder_anchor timestamptz,
  add column if not exists account_reminders_sent integer not null default 0;

insert into public.whatsapp_templates (name, language_code, category, body, variable_names, buttons, example_values, audience, notification_event, plan_requirement, status)
values ('askalert_account_link_reminder', 'en', 'UTILITY',
  'Hi {{name}}, request {{request_ref}} is saved and will go to vendors once your account is linked. Create your account: {{claim_url}}. Reply STOP to stop messages.',
  array['name', 'request_ref', 'claim_url'], '[]'::jsonb,
  '{"name":"Ada","request_ref":"WA-99YVPZ","claim_url":"https://www.askalert.com/auth/claim/?token=example"}'::jsonb,
  'buyer', 'account_link_reminder', null, 'draft')
on conflict (name, language_code) do nothing;

create or replace function public.create_whatsapp_claim_token(p_identity_id uuid, p_purpose text default 'buyer_claim', p_vendor_draft_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_identity record;
  v_raw_token text;
  v_expires timestamptz;
  v_id uuid;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_purpose not in ('buyer_claim', 'vendor_onboarding') then
    raise exception 'invalid_claim_purpose';
  end if;
  select id, phone_e164 into v_identity from public.whatsapp_identities where id = p_identity_id;
  if not found then
    raise exception 'identity_not_found';
  end if;
  v_expires := timezone('utc', now()) + make_interval(days => greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'whatsapp.claim_link_days'), 7), 1));
  v_raw_token := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.whatsapp_claim_tokens (whatsapp_identity_id, phone_e164, token_hash, purpose, vendor_draft_id, expires_at)
  values (v_identity.id, v_identity.phone_e164, encode(extensions.digest(v_raw_token, 'sha256'), 'hex'), p_purpose, p_vendor_draft_id, v_expires)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'token', v_raw_token, 'purpose', p_purpose, 'expires_at', v_expires);
end;
$$;
revoke all on function public.create_whatsapp_claim_token(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.create_whatsapp_claim_token(uuid, text, uuid) to service_role;

-- The reminders count from the first request a number has waiting.
create or replace function public.whatsapp_start_account_reminders()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.requests r
                  where r.whatsapp_identity_id = new.whatsapp_identity_id and r.id <> new.id and r.status::text = 'waiting_for_account') then
    update public.whatsapp_identities
       set account_reminder_anchor = timezone('utc', now()), account_reminders_sent = 0
     where id = new.whatsapp_identity_id;
  end if;
  return null;
end;
$$;
revoke all on function public.whatsapp_start_account_reminders() from public, anon, authenticated;

drop trigger if exists requests_start_account_reminders on public.requests;
create trigger requests_start_account_reminders after insert on public.requests
for each row when (new.status::text = 'waiting_for_account' and new.whatsapp_identity_id is not null)
execute function public.whatsapp_start_account_reminders();

create or replace function public.whatsapp_run_account_reminders(p_now timestamptz default now(), p_limit integer default 100)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_sent integer := 0;
  v_url text;
  v_nth integer;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if extract(hour from p_now at time zone 'Africa/Lagos') < 7 or extract(hour from p_now at time zone 'Africa/Lagos') >= 21 then
    return 0;
  end if;
  for r in
    select i.id, i.wa_profile_name, i.account_reminders_sent sent, i.account_reminder_anchor anchor, q.request_ref
      from public.whatsapp_identities i
      join lateral (select request_ref from public.requests q
                     where q.whatsapp_identity_id = i.id and q.status::text = 'waiting_for_account' and q.waiting_expires_at > p_now
                     order by q.created_at desc limit 1) q on true
     where i.user_id is null and i.opted_out_at is null and not i.blocked and not i.unreachable
       and ((i.account_reminders_sent = 0 and i.account_reminder_anchor <= p_now - interval '24 hours')
         or (i.account_reminders_sent = 1 and i.account_reminder_anchor <= p_now - interval '72 hours'))
     limit greatest(p_limit, 1)
     for update of i skip locked
  loop
    -- A run that was late sends one, not two.
    v_nth := case when r.anchor <= p_now - interval '72 hours' then 2 else 1 end;
    update public.whatsapp_identities set account_reminders_sent = v_nth where id = r.id;
    v_url := 'https://www.askalert.com/auth/claim/?token=' || (public.create_whatsapp_claim_token(r.id, 'buyer_claim')->>'token');
    insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
    values (r.id, 'account-reminder:' || r.id::text || ':' || extract(epoch from r.anchor)::bigint::text || ':' || v_nth::text,
      jsonb_build_object('channel', 'whatsapp', 'kind', 'text',
        'body', 'Request ' || r.request_ref || ' is saved and will go to vendors once your account is linked. Create your account: '
          || v_url || E'\nReply STOP to stop messages.',
        'templateName', 'askalert_account_link_reminder', 'notificationEvent', 'account_link_reminder',
        'templateValues', jsonb_build_object('name', coalesce(nullif(r.wa_profile_name, ''), 'there'), 'request_ref', r.request_ref, 'claim_url', v_url)),
      'queued')
    on conflict (idempotency_key) do nothing;
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end;
$$;
revoke all on function public.whatsapp_run_account_reminders(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.whatsapp_run_account_reminders(timestamptz, integer) to service_role;

do $do$ begin
  perform cron.schedule('askalert-account-link-reminders', '*/15 * * * *', $job$select public.whatsapp_run_account_reminders();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $do$;

notify pgrst, 'reload schema';
