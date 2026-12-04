-- Add optional brief business description to vendor_profiles and expose it in admin_get_vendor().

alter table public.vendor_profiles
  add column if not exists business_description text not null default '';

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_business_description_len,
  add constraint vendor_profiles_business_description_len
    check (char_length(business_description) <= 500);

create or replace function public.admin_get_vendor(p_vendor_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.vendor_profiles;
  v_sensitive boolean;
  v_payout jsonb;
  v_checks jsonb := '[]'::jsonb;
  v_setting_on boolean;
  v_setting_mode text;
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_sensitive := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);

  select * into v_profile from public.vendor_profiles where id = p_vendor_profile_id;
  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'bank_name', d.bank_name,
    'account_name', d.account_name,
    'account_number_last4', d.account_number_last4
  ) into v_payout
  from public.vendor_payout_details d
  where d.vendor_profile_id = p_vendor_profile_id;

  select coalesce((value ->> 'enabled')::boolean, false) into v_setting_on
  from public.app_settings where key = 'verification.identity_check_enabled';
  select coalesce(value ->> 'mode', 'manual') into v_setting_mode
  from public.app_settings where key = 'verification.face_check_mode';

  if v_sensitive then
    select coalesce(jsonb_agg(jsonb_build_object(
      'check_key', c.check_key,
      'recorded_by', c.recorded_by,
      'recorded_at', c.recorded_at,
      'note', c.note,
      'data', c.data
    ) order by c.recorded_at), '[]'::jsonb)
    into v_checks
    from public.vendor_review_checks c
    where c.vendor_profile_id = p_vendor_profile_id;
  end if;

  v_result := jsonb_build_object(
    'id', v_profile.id,
    'entity_type', v_profile.entity_type::text,
    'display_name', v_profile.display_name,
    'legal_name', v_profile.legal_name,
    'date_of_birth', v_profile.date_of_birth,
    'home_address', v_profile.home_address,
    'business_name', v_profile.business_name,
    'business_address', v_profile.business_address,
    'business_description', v_profile.business_description,
    'rc_or_bn_number', v_profile.rc_or_bn_number,
    'status', v_profile.status::text,
    'verification_tiers', to_jsonb(v_profile.verification_tiers),
    'category_slugs', to_jsonb(v_profile.category_slugs),
    'area_slugs', to_jsonb(v_profile.area_slugs),
    'weekly_hours', v_profile.weekly_hours,
    'blackout_dates', to_jsonb(v_profile.blackout_dates),
    'type_slugs_by_category', coalesce(v_profile.onboarding_data -> 'typeSlugsByCategory', '{}'::jsonb),
    'service_slugs_by_category', coalesce(v_profile.onboarding_data -> 'serviceSlugsByCategory', '{}'::jsonb),
    'service_rate_cards', coalesce(v_profile.onboarding_data -> 'serviceRateCards', '[]'::jsonb),
    'payout_status', v_profile.payout_status,
    'payout', v_payout,
    'submitted_at', v_profile.submitted_at,
    'reviewed_at', v_profile.reviewed_at,
    'review_reason', v_profile.review_reason,
    'review_items', to_jsonb(v_profile.review_items),
    'missing_items', to_jsonb(public.vendor_requirements_met(p_vendor_profile_id)),
    'required_checks', to_jsonb(public.vendor_review_required_checks(p_vendor_profile_id)),
    'can_see_sensitive', v_sensitive
  );

  if v_sensitive then
    v_result := v_result || jsonb_build_object(
      'id_number_kind', v_profile.id_number_kind,
      'id_last4', coalesce(v_profile.nin_last4, v_profile.bvn_last4),
      'identity_check_status', v_profile.identity_check_status,
      'identity_check_enabled', coalesce(v_setting_on, false),
      'face_check_mode', v_setting_mode,
      'guarantor', jsonb_build_object(
        'name', v_profile.guarantor_name,
        'relationship', v_profile.guarantor_relationship,
        'phone_last4', v_profile.guarantor_phone_last4
      ),
      'checks', v_checks,
      'document_blockers', public.vendor_document_approval_blockers(p_vendor_profile_id)
    );
  end if;

  return v_result;
end;
$$;

revoke all on function public.admin_get_vendor(uuid) from public, anon;
grant execute on function public.admin_get_vendor(uuid) to authenticated;
