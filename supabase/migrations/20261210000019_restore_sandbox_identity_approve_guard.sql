-- Restore the Prompt 76 guard in admin_review_vendor.
-- The P120n rewrite of this function dropped the check that stops a vendor whose
-- identity check ran in the sandbox from being approved. Body is the P120n
-- definition with that guard put back after the requirements check.
create or replace function public.admin_review_vendor(
  p_vendor_id uuid,
  p_action    text,
  p_reason    text    default '',
  p_message   text    default '',
  p_tier      text    default null,
  p_items     text[]  default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile  public.vendor_profiles;
  v_from     text;
  v_to       text;
  v_reason   text := btrim(coalesce(p_reason, ''));
  v_message  text := btrim(coalesce(p_message, ''));
  v_missing  text[];
  v_open     text[];
  v_blockers jsonb;
  v_identity_on boolean;
  v_requested text;
  v_tiers    public.vendor_verification_tier[];
  v_item     text;
  v_items    text[] := coalesce(p_items, '{}');
  v_event_key text;
begin
  if p_action in ('approve', 'reject', 'suspend', 'unsuspend') then
    if not public.has_admin_role(array['admin_super', 'admin_operations']) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
  elsif p_action = 'request_info' then
    if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
  else
    raise exception 'unknown_action' using errcode = '22023';
  end if;

  select * into v_profile from public.vendor_profiles where id = p_vendor_id for update;
  if not found then raise exception 'no_profile' using errcode = 'P0002'; end if;
  v_from := v_profile.status::text;

  if v_message <> '' and (v_message ~ '[0-9][0-9 -]{8,}[0-9]' or position('@' in v_message) > 0) then
    raise exception 'message_has_personal_data' using errcode = '22023';
  end if;
  if char_length(v_message) > 1000 or char_length(v_reason) > 500 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;

  if p_action = 'approve' then
    if v_from <> 'pending_review' then raise exception 'not_pending' using errcode = 'P0001'; end if;

    v_missing := public.vendor_requirements_met(p_vendor_id);
    if cardinality(v_missing) > 0 then
      raise exception 'incomplete:%', array_to_string(v_missing, ',') using errcode = 'P0001';
    end if;

    -- Prompt 76: a sandbox identity check can never satisfy the production approval gate.
    select coalesce((value ->> 'enabled')::boolean, false) into v_identity_on
      from public.app_settings where key = 'verification.identity_check_enabled';
    if coalesce(v_identity_on, false)
       and v_profile.identity_check_env = 'sandbox'
       and v_profile.identity_check_status = 'matched' then
      raise exception 'sandbox_identity_cannot_approve' using errcode = 'P0001';
    end if;
    v_blockers := public.vendor_document_approval_blockers(p_vendor_id);
    if jsonb_array_length(v_blockers) > 0 then
      raise exception 'document_blockers:%', (
        select string_agg(distinct b ->> 'reason', ',') from jsonb_array_elements(v_blockers) as b
      ) using errcode = 'P0001';
    end if;
    v_open := public.vendor_review_open_checks(p_vendor_id);
    if cardinality(v_open) > 0 then
      raise exception 'checklist_open:%', array_to_string(v_open, ',') using errcode = 'P0001';
    end if;

    v_requested := coalesce(nullif(btrim(coalesce(p_tier, '')), ''),
                            case when v_profile.entity_type::text = 'business' then 'business' else 'id' end);
    if v_requested not in ('phone', 'id', 'business') then raise exception 'tier_not_available' using errcode = '22023'; end if;
    if v_requested = 'business' and v_profile.entity_type::text <> 'business' then
      raise exception 'tier_not_supported' using errcode = '22023';
    end if;
    v_tiers := case v_requested
      when 'phone' then array['phone']::public.vendor_verification_tier[]
      when 'id'    then array['phone','id']::public.vendor_verification_tier[]
      else              array['phone','id','business']::public.vendor_verification_tier[]
    end;

    v_to := 'approved';
    v_event_key := 'vendor.approved';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'approved'::public.vendor_profile_status, verification_tiers = v_tiers,
           review_reason = null, review_items = '{}',
           reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(), updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    insert into public.user_roles (user_id, role, status) values (v_profile.user_id, 'vendor', 'active')
    on conflict (user_id, role) do update set status = 'active';

  elsif p_action = 'request_info' then
    if v_from <> 'pending_review' then raise exception 'not_pending' using errcode = 'P0001'; end if;
    if cardinality(v_items) < 1 or cardinality(v_items) > 30 then raise exception 'items_required' using errcode = '22023'; end if;
    foreach v_item in array v_items loop
      if v_item !~ '^(doc:[a-z_]+|licence:[a-z0-9-]{1,60}/[a-z0-9-]{1,80}:[a-z0-9-]{1,80}|[a-z_]{2,40})$' then
        raise exception 'invalid_items' using errcode = '22023';
      end if;
    end loop;
    if char_length(v_message) < 5 then raise exception 'message_required' using errcode = '22023'; end if;

    v_to := 'needs_info';
    v_event_key := 'vendor.needs_info';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'needs_info'::public.vendor_profile_status, review_reason = v_message,
           review_items = v_items, reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(),
           updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    delete from public.vendor_review_checks where vendor_profile_id = p_vendor_id;
    insert into public.user_roles (user_id, role, status) values (v_profile.user_id, 'vendor', 'pending')
    on conflict (user_id, role) do update set status = 'pending';

  elsif p_action = 'reject' then
    if v_from not in ('pending_review', 'needs_info') then raise exception 'not_reviewable' using errcode = 'P0001'; end if;
    if char_length(v_reason) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
    if char_length(v_message) < 5 then raise exception 'message_required' using errcode = '22023'; end if;

    v_to := 'rejected';
    v_event_key := 'vendor.rejected';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'rejected'::public.vendor_profile_status, review_reason = v_message, review_items = '{}',
           reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(), updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    delete from public.vendor_review_checks where vendor_profile_id = p_vendor_id;
    insert into public.user_roles (user_id, role, status) values (v_profile.user_id, 'vendor', 'pending')
    on conflict (user_id, role) do update set status = 'pending';

  elsif p_action = 'suspend' then
    if v_from <> 'approved' then raise exception 'not_approved' using errcode = 'P0001'; end if;
    if char_length(v_reason) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

    v_to := 'suspended';
    v_event_key := 'admin.suspend_user';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'suspended'::public.vendor_profile_status, review_reason = nullif(v_message, ''),
           reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(), updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);
    update public.user_roles set status = 'suspended'
     where user_id = v_profile.user_id and role = 'vendor';

  else -- unsuspend
    if v_from <> 'suspended' then raise exception 'not_suspended' using errcode = 'P0001'; end if;
    if char_length(v_reason) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

    v_to := 'approved';
    v_event_key := 'admin.unsuspend_user';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'approved'::public.vendor_profile_status, review_reason = null,
           reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(), updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);
    update public.user_roles set status = 'active'
     where user_id = v_profile.user_id and role = 'vendor';
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text, 'vendor_' || p_action, 'vendor_profiles', p_vendor_id,
    jsonb_strip_nulls(jsonb_build_object(
      'from', v_from, 'to', v_to,
      'reason', nullif(v_reason, ''),
      'message', nullif(v_message, ''),
      'items', case when p_action = 'request_info' then to_jsonb(v_items) else null end,
      'tiers', case when p_action = 'approve' then to_jsonb(v_tiers) else null end
    ))
  );

  -- Notify (event 7: vendor.approved / vendor.needs_info / vendor.rejected; event 6: suspend/unsuspend)
  if v_event_key is not null then
    perform public.notify(
      p_user_id    := v_profile.user_id::text,
      p_mode       := 'vendor',
      p_event_key  := v_event_key,
      p_params     := '{}'::jsonb,
      p_dedupe_key := v_event_key || ':' || p_vendor_id::text || ':' ||
                      to_char(timezone('utc', now()), 'YYYY-MM-DD-HH24')
    );
  end if;

  return jsonb_build_object('status', v_to);
end;
$$;
revoke all on function public.admin_review_vendor(uuid, text, text, text, text, text[]) from public, anon;
grant execute on function public.admin_review_vendor(uuid, text, text, text, text, text[]) to authenticated;
