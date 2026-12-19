-- Quiet hours switches per channel (WhatsApp, push, email), set by a super admin.
--
-- ON (the default, today's behaviour): a notice that falls in the person's quiet hours waits until they end.
-- OFF: nobody is held on that channel at any hour. In-app notices were never held.
-- The per-person hours (notification_preferences.quiet_hours) and the migration 112 exemptions are untouched.
--
-- Same write path as the staged wording switch (migration 114): one setter, a super admin check on the server, one audit row,
-- and no direct writes to app_settings. Turning a channel OFF also releases the notices already waiting on that channel.

insert into public.app_settings (key, value)
values
  ('quiet_hours_whatsapp', 'true'::jsonb),
  ('quiet_hours_push', 'true'::jsonb),
  ('quiet_hours_email', 'true'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 1. The setter. Returns how many waiting notices were released (0 when turned ON or unchanged).
--    A released notice is not sent here: its wait is cut to 90 seconds, which is longer than the 60 second cache the senders
--    keep of this switch, so the next drain reads the new value and sends it instead of holding it again.
-- ---------------------------------------------------------------------------
create or replace function public.set_quiet_hours_switch(p_channel text, p_enabled boolean)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed boolean;
  v_released integer := 0;
  v_more integer := 0;
begin
  if p_channel is null or p_channel not in ('whatsapp', 'push', 'email') or p_enabled is null then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_changed := public.global_switch_write('quiet_hours_' || p_channel, p_enabled);

  if p_enabled = false then
    update public.buyer_update_deliveries d
       set not_before = timezone('utc', now()) + interval '90 seconds',
           updated_at = timezone('utc', now())
     where d.status = 'queued'
       and d.channel = p_channel
       and d.reason = 'quiet_hours'
       and d.claimed_at is null
       and d.not_before > timezone('utc', now()) + interval '90 seconds';
    get diagnostics v_released = row_count;

    if p_channel = 'email' then
      update public.vendor_status_emails e
         set not_before = now() + interval '90 seconds'
       where e.status = 'pending'
         and e.last_note = 'quiet_hours'
         and e.claimed_at is null
         and e.not_before > now() + interval '90 seconds';
      get diagnostics v_more = row_count;
      v_released := v_released + v_more;
    end if;
  end if;

  return v_released;
end;
$$;

revoke all on function public.set_quiet_hours_switch(text, boolean) from public, anon;
grant execute on function public.set_quiet_hours_switch(text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. One person's quiet hours, for the sender that did not load their preferences (booking WhatsApp used a fixed 21:00 to 07:00).
--    Service role only. The default is the same 21:00 to 07:00 Lagos time.
-- ---------------------------------------------------------------------------
create or replace function public.notification_person_quiet_hours(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_qh jsonb;
  v_start integer;
  v_end integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select np.quiet_hours into v_qh
    from public.notification_preferences np
   where np.user_id = p_user_id::text;

  v_start := case when v_qh is not null and (v_qh ->> 'startHour') ~ '^[0-9]{1,2}$' then (v_qh ->> 'startHour')::integer end;
  v_end := case when v_qh is not null and (v_qh ->> 'endHour') ~ '^[0-9]{1,2}$' then (v_qh ->> 'endHour')::integer end;
  if v_start is null or v_end is null or v_start > 23 or v_end > 23 then
    v_start := 21;
    v_end := 7;
  end if;
  return jsonb_build_object('startHour', v_start, 'endHour', v_end);
end;
$$;

revoke all on function public.notification_person_quiet_hours(uuid) from public, anon, authenticated;
grant execute on function public.notification_person_quiet_hours(uuid) to service_role;
