-- Publish catalog categories the buyer home and admin list need.
-- Idempotent. Does not archive or delete existing rows.


insert into public.categories (id, slug, name, icon, status)
values ('22222222-2222-4222-8222-222222222205', 'beauty-at-home', 'Beauty at home', 'sparkle', 'pilot')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon,
    status = case
      when public.categories.status = 'draft' then 'pilot'
      else public.categories.status
    end;

insert into public.category_versions (
  id, category_id, version_number, note, status, published, published_at, config, created_by
)
select '33333333-3333-4333-8333-333333333305', c.id, 1, 'Catalog publish', 'pilot', true, timezone('utc', now()), '{"slug":"beauty-at-home","name":"Beauty at home","icon":"sparkle","status":"pilot","pricing_mode":"quote","negotiation":"assisted","autopilot_max_rounds":1,"commission_pct":12,"escrow":{"mode":"fixed","default_hold_pct":60,"min_hold_pct":0,"max_hold_pct":100,"vendor_min_release_pct":0,"auto_release_hours":24,"fee_bearer":"vendor","refund_commission_on_vendor_fault":true},"inspection_required":false,"fulfilment":"provider","vendor_requirements":["Portfolio photos","Own kit or disclosed kit fee","Lagos home-visit coverage"],"media_allowed":["photo"],"max_vendors_per_mission":5,"response_deadline_minutes":90,"attributes":[{"key":"service","label":"Service","type":"select","required":true,"applies_to":"both","options":["makeup","nails","hair","lashes","spa"]},{"key":"appointment_date","label":"Appointment date","type":"date","required":true,"applies_to":"need"},{"key":"preferred_time","label":"Preferred time","type":"select","required":true,"applies_to":"need","options":["morning","afternoon","evening"]},{"key":"area","label":"Area","type":"area","required":true,"applies_to":"both","validation":{"min_length":2,"max_length":80}},{"key":"budget","label":"Budget","type":"money","required":true,"applies_to":"need","unit":"NGN","validation":{"min":1000000}},{"key":"quote_amount","label":"Quote amount","type":"money","required":true,"applies_to":"offer","unit":"NGN","validation":{"min":800000}}],"agent":{"tone":"Friendly and detail-aware.","extra_rules":["Confirm power and water access for the visit.","Ask for inspiration photos when the buyer has a look in mind."],"negotiation_hints":["Bundle lashes and makeup when the buyer needs both.","Protect travel fees for far areas instead of cutting service quality."]},"ranking_weights":{"price":0.25,"rating":0.35,"response_speed":0.15,"proximity":0.15,"fit":0.1}}'::jsonb, 'migration'
from public.categories c
where c.slug = 'beauty-at-home'
  and not exists (
    select 1 from public.category_versions v where v.category_id = c.id
  )
on conflict (id) do nothing;

update public.categories c
set current_version_id = v.id
from public.category_versions v
where c.slug = 'beauty-at-home'
  and v.category_id = c.id
  and c.current_version_id is null;

update public.category_versions v
set status = 'pilot',
    published = true,
    published_at = coalesce(v.published_at, timezone('utc', now())),
    config = jsonb_set(v.config, '{status}', '"pilot"'::jsonb)
from public.categories c
where c.slug = 'beauty-at-home'
  and v.id = c.current_version_id
  and c.status = 'pilot'
  and (v.published = false or v.config->>'status' = 'draft' or v.status = 'draft');

insert into public.categories (id, slug, name, icon, status)
values ('22222222-2222-4222-8222-222222222206', 'auto-services', 'Auto services', 'wrench', 'pilot')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon,
    status = case
      when public.categories.status = 'draft' then 'pilot'
      else public.categories.status
    end;

insert into public.category_versions (
  id, category_id, version_number, note, status, published, published_at, config, created_by
)
select '33333333-3333-4333-8333-333333333306', c.id, 1, 'Catalog publish', 'pilot', true, timezone('utc', now()), '{"slug":"auto-services","name":"Auto services","icon":"wrench","status":"pilot","pricing_mode":"quote","negotiation":"assisted","autopilot_max_rounds":2,"commission_pct":10,"escrow":{"mode":"buyer_selectable","default_hold_pct":60,"min_hold_pct":0,"max_hold_pct":100,"vendor_min_release_pct":0,"auto_release_hours":48,"fee_bearer":"vendor","refund_commission_on_vendor_fault":true},"inspection_required":true,"fulfilment":"none","vendor_requirements":["Workshop address or mobile van details","Spare-parts policy in writing","At least one mechanic on duty"],"media_allowed":["photo","voice_note"],"max_vendors_per_mission":4,"response_deadline_minutes":120,"attributes":[{"key":"vehicle_make","label":"Vehicle make","type":"text","required":true,"applies_to":"need","validation":{"min_length":2,"max_length":40}},{"key":"issue","label":"Issue","type":"text","required":true,"applies_to":"need","validation":{"min_length":5,"max_length":240}},{"key":"service_type","label":"Service type","type":"select","required":true,"applies_to":"both","options":["diagnostics","servicing","bodywork","tyres","towing"]},{"key":"area","label":"Area","type":"area","required":true,"applies_to":"both","validation":{"min_length":2,"max_length":80}},{"key":"budget","label":"Budget","type":"money","required":true,"applies_to":"need","unit":"NGN","validation":{"min":1000000}},{"key":"quote_amount","label":"Quote amount","type":"money","required":true,"applies_to":"offer","unit":"NGN","validation":{"min":500000}},{"key":"mobile_service","label":"Can come to me","type":"boolean","required":false,"applies_to":"offer"}],"agent":{"tone":"Practical and safety-first.","extra_rules":["Separate labour and parts in every quote.","Warn the buyer before any repair that needs extra parts."],"negotiation_hints":["Ask for a diagnosis fee credit when the buyer proceeds with the repair.","Prefer workshops with a clear warranty window."]},"ranking_weights":{"price":0.3,"rating":0.3,"response_speed":0.2,"proximity":0.15,"fit":0.05}}'::jsonb, 'migration'
from public.categories c
where c.slug = 'auto-services'
  and not exists (
    select 1 from public.category_versions v where v.category_id = c.id
  )
on conflict (id) do nothing;

update public.categories c
set current_version_id = v.id
from public.category_versions v
where c.slug = 'auto-services'
  and v.category_id = c.id
  and c.current_version_id is null;

update public.category_versions v
set status = 'pilot',
    published = true,
    published_at = coalesce(v.published_at, timezone('utc', now())),
    config = jsonb_set(v.config, '{status}', '"pilot"'::jsonb)
from public.categories c
where c.slug = 'auto-services'
  and v.id = c.current_version_id
  and c.status = 'pilot'
  and (v.published = false or v.config->>'status' = 'draft' or v.status = 'draft');

insert into public.categories (id, slug, name, icon, status)
values ('22222222-2222-4222-8222-222222222208', 'tutors', 'Tutors', 'book', 'pilot')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon,
    status = case
      when public.categories.status = 'draft' then 'pilot'
      else public.categories.status
    end;

insert into public.category_versions (
  id, category_id, version_number, note, status, published, published_at, config, created_by
)
select '33333333-3333-4333-8333-333333333308', c.id, 1, 'Catalog publish', 'pilot', true, timezone('utc', now()), '{"slug":"tutors","name":"Tutors","icon":"book","status":"pilot","pricing_mode":"rate_card","negotiation":"assisted","autopilot_max_rounds":1,"commission_pct":12,"escrow":{"mode":"fixed","default_hold_pct":60,"min_hold_pct":0,"max_hold_pct":100,"vendor_min_release_pct":0,"auto_release_hours":48,"fee_bearer":"vendor","refund_commission_on_vendor_fault":true},"inspection_required":false,"fulfilment":"provider","vendor_requirements":["Subject competence proof","Lagos home or online availability","Safeguarding contact for under-18 learners"],"media_allowed":["photo"],"max_vendors_per_mission":5,"response_deadline_minutes":180,"attributes":[{"key":"subject","label":"Subject","type":"text","required":true,"applies_to":"both","validation":{"min_length":2,"max_length":60}},{"key":"learner_level","label":"Learner level","type":"select","required":true,"applies_to":"need","options":["primary","js1_js3","ss1_ss3","university","professional"]},{"key":"mode","label":"Mode","type":"select","required":true,"applies_to":"both","options":["in_person","online","either"]},{"key":"sessions_per_week","label":"Sessions per week","type":"number","required":true,"applies_to":"need","validation":{"min":1,"max":14}},{"key":"area","label":"Area","type":"area","required":false,"applies_to":"both","validation":{"min_length":2,"max_length":80}},{"key":"budget_per_session","label":"Budget per session","type":"money","required":true,"applies_to":"need","unit":"NGN","validation":{"min":300000}},{"key":"session_rate","label":"Session rate","type":"money","required":true,"applies_to":"offer","unit":"NGN","validation":{"min":300000}}],"agent":{"tone":"Encouraging and clear.","extra_rules":["Confirm whether the learner is under 18.","Match curriculum goals before negotiating rate."],"negotiation_hints":["Offer a trial session when tutors are close on price.","Prefer tutors who can share a simple lesson plan."]},"ranking_weights":{"price":0.2,"rating":0.35,"response_speed":0.15,"proximity":0.15,"fit":0.15}}'::jsonb, 'migration'
from public.categories c
where c.slug = 'tutors'
  and not exists (
    select 1 from public.category_versions v where v.category_id = c.id
  )
on conflict (id) do nothing;

update public.categories c
set current_version_id = v.id
from public.category_versions v
where c.slug = 'tutors'
  and v.category_id = c.id
  and c.current_version_id is null;

update public.category_versions v
set status = 'pilot',
    published = true,
    published_at = coalesce(v.published_at, timezone('utc', now())),
    config = jsonb_set(v.config, '{status}', '"pilot"'::jsonb)
from public.categories c
where c.slug = 'tutors'
  and v.id = c.current_version_id
  and c.status = 'pilot'
  and (v.published = false or v.config->>'status' = 'draft' or v.status = 'draft');

insert into public.categories (id, slug, name, icon, status)
values ('22222222-2222-4222-8222-222222222210', 'tailoring', 'Tailoring and Bespoke Fashion', 'scissors', 'pilot')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon,
    status = case
      when public.categories.status = 'draft' then 'pilot'
      else public.categories.status
    end;

insert into public.category_versions (
  id, category_id, version_number, note, status, published, published_at, config, created_by
)
select '33333333-3333-4333-8333-333333333310', c.id, 1, 'Catalog publish', 'pilot', true, timezone('utc', now()), '{"slug":"tailoring","name":"Tailoring and Bespoke Fashion","icon":"scissors","status":"pilot","pricing_mode":"rate_card","negotiation":"assisted","autopilot_max_rounds":1,"commission_pct":10,"escrow":{"mode":"none","default_hold_pct":0,"min_hold_pct":0,"max_hold_pct":0,"vendor_min_release_pct":0,"auto_release_hours":48,"fee_bearer":"vendor","refund_commission_on_vendor_fault":true},"inspection_required":false,"fulfilment":"provider","vendor_requirements":["Verified ID","Passport photo","Address verification","Guarantor or referee","Trade evidence"],"media_allowed":["photo","voice_note"],"max_vendors_per_mission":4,"response_deadline_minutes":180,"location_rule":"specific","location_role":"at_buyer","attributes":[{"key":"outfit_type","label":"Outfit type","type":"select","required":true,"applies_to":"need","options":["aso-ebi-group","native-wear-men","native-wear-women","bridal-wedding","corporate-uniform","alterations"]},{"key":"pieces","label":"Pieces","type":"number","required":true,"applies_to":"need","validation":{"min":1,"max":200}},{"key":"fabric_supplied","label":"Who supplies the fabric","type":"select","required":true,"applies_to":"need","options":["customer","vendor"]},{"key":"required_delivery_date","label":"Required delivery date","type":"date","required":true,"applies_to":"need"}],"agent":{"tone":"Warm and practical.","extra_rules":["Confirm fabric, measurements, and the delivery date before a price.","Bulk aso-ebi uses piece bands."],"negotiation_hints":["Ask for a reference photo when the style is unclear."]},"ranking_weights":{"price":0.25,"rating":0.3,"response_speed":0.15,"proximity":0.15,"fit":0.15}}'::jsonb, 'migration'
from public.categories c
where c.slug = 'tailoring'
  and not exists (
    select 1 from public.category_versions v where v.category_id = c.id
  )
on conflict (id) do nothing;

update public.categories c
set current_version_id = v.id
from public.category_versions v
where c.slug = 'tailoring'
  and v.category_id = c.id
  and c.current_version_id is null;

update public.category_versions v
set status = 'pilot',
    published = true,
    published_at = coalesce(v.published_at, timezone('utc', now())),
    config = jsonb_set(v.config, '{status}', '"pilot"'::jsonb)
from public.categories c
where c.slug = 'tailoring'
  and v.id = c.current_version_id
  and c.status = 'pilot'
  and (v.published = false or v.config->>'status' = 'draft' or v.status = 'draft');

insert into public.categories (id, slug, name, icon, status)
values ('22222222-2222-4222-8222-222222222211', 'carpentry', 'Carpentry and Interior Finishing', 'hammer', 'pilot')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon,
    status = case
      when public.categories.status = 'draft' then 'pilot'
      else public.categories.status
    end;

insert into public.category_versions (
  id, category_id, version_number, note, status, published, published_at, config, created_by
)
select '33333333-3333-4333-8333-333333333311', c.id, 1, 'Catalog publish', 'pilot', true, timezone('utc', now()), '{"slug":"carpentry","name":"Carpentry and Interior Finishing","icon":"hammer","status":"pilot","pricing_mode":"quote","negotiation":"assisted","autopilot_max_rounds":1,"commission_pct":10,"escrow":{"mode":"none","default_hold_pct":0,"min_hold_pct":0,"max_hold_pct":0,"vendor_min_release_pct":0,"auto_release_hours":72,"fee_bearer":"vendor","refund_commission_on_vendor_fault":true},"inspection_required":true,"fulfilment":"provider","vendor_requirements":["Verified ID","Passport photo","Address verification","Guarantor or referee","Trade evidence"],"media_allowed":["photo","voice_note"],"max_vendors_per_mission":4,"response_deadline_minutes":180,"location_rule":"specific","location_role":"at_buyer","attributes":[{"key":"site_type","label":"Site type","type":"select","required":true,"applies_to":"need","options":["residential","commercial"]},{"key":"work","label":"Work","type":"select","required":true,"applies_to":"need","options":["custom-furniture","kitchen-cabinets","pop-and-ceilings","painting","doors-and-frames","wall-panelling","flooring"]},{"key":"area","label":"Area","type":"area","required":true,"applies_to":"both","validation":{"min_length":2,"max_length":80}}],"agent":{"tone":"Plain and careful.","extra_rules":["A site visit and measurement come before a price.","Quotes list materials, progress, and completion."],"negotiation_hints":["Ask for room sizes when the buyer has them."]},"ranking_weights":{"price":0.25,"rating":0.3,"response_speed":0.15,"proximity":0.2,"fit":0.1}}'::jsonb, 'migration'
from public.categories c
where c.slug = 'carpentry'
  and not exists (
    select 1 from public.category_versions v where v.category_id = c.id
  )
on conflict (id) do nothing;

update public.categories c
set current_version_id = v.id
from public.category_versions v
where c.slug = 'carpentry'
  and v.category_id = c.id
  and c.current_version_id is null;

update public.category_versions v
set status = 'pilot',
    published = true,
    published_at = coalesce(v.published_at, timezone('utc', now())),
    config = jsonb_set(v.config, '{status}', '"pilot"'::jsonb)
from public.categories c
where c.slug = 'carpentry'
  and v.id = c.current_version_id
  and c.status = 'pilot'
  and (v.published = false or v.config->>'status' = 'draft' or v.status = 'draft');

insert into public.categories (id, slug, name, icon, status)
values ('22222222-2222-4222-8222-222222222212', 'security', 'Security', 'shield', 'pilot')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon,
    status = case
      when public.categories.status = 'draft' then 'pilot'
      else public.categories.status
    end;

insert into public.category_versions (
  id, category_id, version_number, note, status, published, published_at, config, created_by
)
select '33333333-3333-4333-8333-333333333312', c.id, 1, 'Catalog publish', 'pilot', true, timezone('utc', now()), '{"slug":"security","name":"Security","icon":"shield","status":"pilot","pricing_mode":"quote","negotiation":"assisted","autopilot_max_rounds":1,"commission_pct":10,"escrow":{"mode":"none","default_hold_pct":0,"min_hold_pct":0,"max_hold_pct":0,"vendor_min_release_pct":0,"auto_release_hours":24,"fee_bearer":"vendor","refund_commission_on_vendor_fault":true},"inspection_required":false,"fulfilment":"provider","vendor_requirements":["Verified ID","Passport photo","Address verification","Guarantor or referee","Licence or company registration"],"media_allowed":["photo"],"max_vendors_per_mission":4,"response_deadline_minutes":120,"location_rule":"specific","location_role":"at_buyer","attributes":[{"key":"coverage","label":"Coverage","type":"select","required":true,"applies_to":"need","options":["event","residential","corporate","construction-site","vip"]},{"key":"start_date","label":"Start date","type":"date","required":true,"applies_to":"need"},{"key":"guards_needed","label":"Guards needed","type":"number","required":true,"applies_to":"need","validation":{"min":1,"max":40}}],"agent":{"tone":"Calm and precise.","extra_rules":["Confirm the site address before a guard is assigned.","Ask how many hours of cover the buyer needs."],"negotiation_hints":["Prefer a daytime rate when the brief is still open."]},"ranking_weights":{"price":0.2,"rating":0.3,"response_speed":0.2,"proximity":0.2,"fit":0.1}}'::jsonb, 'migration'
from public.categories c
where c.slug = 'security'
  and not exists (
    select 1 from public.category_versions v where v.category_id = c.id
  )
on conflict (id) do nothing;

update public.categories c
set current_version_id = v.id
from public.category_versions v
where c.slug = 'security'
  and v.category_id = c.id
  and c.current_version_id is null;

update public.category_versions v
set status = 'pilot',
    published = true,
    published_at = coalesce(v.published_at, timezone('utc', now())),
    config = jsonb_set(v.config, '{status}', '"pilot"'::jsonb)
from public.categories c
where c.slug = 'security'
  and v.id = c.current_version_id
  and c.status = 'pilot'
  and (v.published = false or v.config->>'status' = 'draft' or v.status = 'draft');

insert into public.categories (id, slug, name, icon, status)
values ('22222222-2222-4222-8222-222222222213', 'professional-services', 'Professional services', 'briefcase', 'pilot')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon,
    status = case
      when public.categories.status = 'draft' then 'pilot'
      else public.categories.status
    end;

insert into public.category_versions (
  id, category_id, version_number, note, status, published, published_at, config, created_by
)
select '33333333-3333-4333-8333-333333333313', c.id, 1, 'Catalog publish', 'pilot', true, timezone('utc', now()), '{"slug":"professional-services","name":"Professional services","icon":"briefcase","status":"pilot","pricing_mode":"rate_card","negotiation":"assisted","autopilot_max_rounds":1,"commission_pct":10,"escrow":{"mode":"none","default_hold_pct":0,"min_hold_pct":0,"max_hold_pct":0,"vendor_min_release_pct":0,"auto_release_hours":72,"fee_bearer":"vendor","refund_commission_on_vendor_fault":true},"inspection_required":false,"fulfilment":"none","vendor_requirements":["Verified ID","Practice or business registration","Sample work or service menu"],"media_allowed":["photo"],"max_vendors_per_mission":5,"response_deadline_minutes":240,"location_rule":"specific","location_role":"at_buyer","attributes":[{"key":"service_line","label":"Service line","type":"select","required":true,"applies_to":"need","options":["legal","accounting","consulting","marketing"]},{"key":"brief","label":"What do you need?","type":"text","required":true,"applies_to":"need","validation":{"min_length":10,"max_length":400}},{"key":"needed_by","label":"Needed by","type":"date","required":true,"applies_to":"need"}],"agent":{"tone":"Clear and respectful.","extra_rules":["Ask for the deadline before comparing fees.","Keep the brief free of account numbers."],"negotiation_hints":["Start from the published hourly rate."]},"ranking_weights":{"price":0.25,"rating":0.3,"response_speed":0.2,"proximity":0.1,"fit":0.15}}'::jsonb, 'migration'
from public.categories c
where c.slug = 'professional-services'
  and not exists (
    select 1 from public.category_versions v where v.category_id = c.id
  )
on conflict (id) do nothing;

update public.categories c
set current_version_id = v.id
from public.category_versions v
where c.slug = 'professional-services'
  and v.category_id = c.id
  and c.current_version_id is null;

update public.category_versions v
set status = 'pilot',
    published = true,
    published_at = coalesce(v.published_at, timezone('utc', now())),
    config = jsonb_set(v.config, '{status}', '"pilot"'::jsonb)
from public.categories c
where c.slug = 'professional-services'
  and v.id = c.current_version_id
  and c.status = 'pilot'
  and (v.published = false or v.config->>'status' = 'draft' or v.status = 'draft');
