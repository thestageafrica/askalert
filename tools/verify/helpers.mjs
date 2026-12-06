import { randomUUID } from 'node:crypto';

export const NIN = '12345678901';

/** Turn the identity check switch on or off, the way an admin setting would. */
export async function setIdentitySwitch(admin, on) {
  await admin.query(
    `insert into public.app_settings (key, value)
     values ('verification.identity_check_enabled', jsonb_build_object('enabled', $1::boolean))
     on conflict (key) do update set value = excluded.value`,
    [on],
  );
}

/** Set a column the guard locks. Done with the internal flag, like the server functions do. */
export async function setLocked(admin, sql, params = []) {
  await admin.query("select set_config('askalert.vendor_internal', 'on', false)");
  try {
    await admin.query(sql, params);
  } finally {
    await admin.query("select set_config('askalert.vendor_internal', 'off', false)");
  }
}

/**
 * A vendor with everything filled in except the face check or live photo.
 * The ID number is saved through the real function, so it is encrypted the real way.
 */
export async function createVendor(admin, as, options = {}) {
  const {
    status = 'draft',
    identityStatus = 'self_declared',
    withLiveFace = false,
    entityType = 'individual',
    services = null,
    extraDocs = [],
  } = options;
  const business = entityType === 'business';
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@verify.test`]);

  const onboarding = {
    serviceRateCards: [{ serviceSlug: 'x' }],
    ...(services ? { serviceSlugsByCategory: services } : {}),
  };
  const { rows } = await admin.query(
    `insert into public.vendor_profiles
       (user_id, entity_type, display_name, legal_name, date_of_birth, home_address,
        business_name, business_address, rc_or_bn_number, category_slugs, area_slugs,
        weekly_hours, onboarding_data)
     values ($1, $2::public.vendor_entity_type, 'Test Vendor', 'Test Vendor Legal', '1990-01-01',
        '12 Admiralty Way, Lekki', $3, $4, $5, $6::text[], array['lekki'],
        '[{"day":1,"open":true,"from":"09:00","to":"17:00"}]'::jsonb, $7::jsonb)
     returning id`,
    [
      userId,
      entityType,
      business ? 'Test Co' : null,
      business ? '5 Business Road, Lekki' : '',
      business ? 'RC123456' : '',
      services ? Object.keys(services) : ['plumbing'],
      JSON.stringify(onboarding),
    ],
  );
  const profileId = rows[0].id;

  await as({ role: 'authenticated', sub: userId }, (c) =>
    c.query("select public.save_vendor_identity_number('nin', $1)", [NIN]),
  );

  const kinds = [
    'government_id',
    'selfie_with_id',
    'passport_photo',
    ...(withLiveFace ? ['live_face'] : []),
    ...(business ? ['business_registration', 'business_address_proof'] : []),
  ];
  for (const kind of kinds) {
    await addDocument(admin, profileId, userId, kind);
  }
  for (const doc of extraDocs) {
    await addDocument(admin, profileId, userId, doc.kind, doc);
  }

  if (identityStatus !== 'self_declared') {
    await setLocked(admin, 'update public.vendor_profiles set identity_check_status = $1 where id = $2', [
      identityStatus,
      profileId,
    ]);
  }
  if (status !== 'draft') {
    await setLocked(admin, 'update public.vendor_profiles set status = $1::public.vendor_profile_status where id = $2', [
      status,
      profileId,
    ]);
  }
  return { userId, profileId };
}

/** Store one uploaded file row for a vendor. Returns its storage path. */
export async function addDocument(admin, profileId, userId, kind, extra = {}) {
  const path = `${profileId}/${kind}/${randomUUID()}.jpg`;
  await admin.query(
    `insert into public.vendor_documents
       (vendor_profile_id, owner_user_id, kind, file_name, mime, bytes, storage_path, status,
        capture_purpose, service_ref, requirement_key)
     values ($1, $2, $3::public.vendor_document_kind, $4, 'image/jpeg', 1000, $5, 'uploaded', $6, $7, $8)`,
    [
      profileId,
      userId,
      kind,
      `${kind}.jpg`,
      path,
      kind === 'live_face' ? 'onboarding' : null,
      extra.serviceRef ?? null,
      extra.requirementKey ?? null,
    ],
  );
  return path;
}

/** A signed-in admin with one role. Role names are the database ones, e.g. admin_support. */
export async function createAdmin(admin, role) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@admin.test`]);
  await admin.query("insert into public.user_roles (user_id, role, status) values ($1, $2, 'active')", [userId, role]);
  return { userId };
}

/** Run submit_vendor_profile as that vendor. */
export function submit(as, userId) {
  return as({ role: 'authenticated', sub: userId }, (c) => c.query('select public.submit_vendor_profile() as result'));
}

export const signedIn = (userId) => ({ role: 'authenticated', sub: userId });

/** A vendor who has submitted and is waiting in the queue. The face switch is OFF, so a live photo is used. */
export async function queued({ admin, as }, options = {}) {
  await setIdentitySwitch(admin, false);
  const v = await createVendor(admin, as, { withLiveFace: true, ...options });
  await submit(as, v.userId);
  return v;
}

/** Run SQL as a signed-in person. */
export const run = (as, who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params));

/** Call admin_review_vendor as that admin. */
export const review = (as, who, profileId, action, args = {}) =>
  run(as, who, 'select public.admin_review_vendor($1, $2, $3, $4, $5, $6::text[]) as r', [
    profileId,
    action,
    args.reason ?? '',
    args.message ?? '',
    args.tier ?? null,
    args.items ?? [],
  ]);

export const tick = (as, who, profileId, key, data = {}) =>
  run(as, who, 'select public.admin_set_vendor_check($1, $2, true, null, $3::jsonb)', [
    profileId,
    key,
    JSON.stringify(data),
  ]);

/** The extra detail some checklist ticks need. */
export const dataFor = (key) =>
  key === 'guarantor_reached'
    ? { call_date: '2026-01-01' }
    : key.startsWith('licence:')
      ? { licence_number: 'LIC-1234' }
      : {};

export async function requiredChecks(as, who, profileId) {
  const { rows } = await run(as, who, 'select public.vendor_review_required_checks($1) as k', [profileId]);
  return rows[0].k;
}

/** Tick every box the review needs, so the vendor can be approved. */
export async function tickAll(as, who, profileId) {
  for (const key of await requiredChecks(as, who, profileId)) {
    await tick(as, who, profileId, key, dataFor(key));
  }
}

export async function profileRow(admin, profileId) {
  const { rows } = await admin.query(
    'select status::text as status, identity_check_status from public.vendor_profiles where id = $1',
    [profileId],
  );
  return rows[0];
}

/**
 * Assign an active plan for a mode (buyer|vendor). Defaults to free.
 * Optional wallet credits avoid plan_limit_reached when fixtures burn allowance.
 */
export async function assignPlan(
  admin,
  userId,
  {
    mode = 'buyer',
    planId = mode === 'vendor' ? 'plan_vendor_free' : 'plan_buyer_free',
    version = 2,
    credits = 0,
  } = {},
) {
  await admin.query(
    `delete from public.subscriptions
      where user_id = $1 and mode = $2 and status = 'active'`,
    [userId, mode],
  );
  await admin.query(
    `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
     values ($1, $2, $3, $4, timezone('utc', now()), timezone('utc', now()) + interval '30 days', 'active')`,
    [userId, planId, version, mode],
  );
  if (credits > 0) {
    await admin.query(
      `insert into public.credit_wallets (user_id, mode, balance_minor, currency)
       values ($1, $2, $3, 'NGN')
       on conflict (user_id, mode) do update
         set balance_minor = greatest(public.credit_wallets.balance_minor, excluded.balance_minor)`,
      [userId, mode, credits],
    );
  }
}

/** High monthly request cap for abuse/dedupe fixtures that intentionally create many asks. */
export async function assignHighRequestPlan(admin, userId, requestsPerMonth = 100_000) {
  const planId = `plan_verify_hi_${userId.replace(/-/g, '').slice(0, 10)}`;
  await admin.query(
    `insert into public.plans (id, slug, audience, name, disabled)
     values ($1, $2, 'buyer', 'Verify high requests', false)
     on conflict (id) do nothing`,
    [planId, planId],
  );
  await admin.query(
    `insert into public.plan_versions (plan_id, version, price_minor, currency, period_days, limits, features, change_note)
     values ($1, 1, 0, 'NGN', 30, $2::jsonb, '{"label":"Verify high","enabled":true}'::jsonb, 'verify fixture')
     on conflict (plan_id, version) do update set limits = excluded.limits`,
    [
      planId,
      JSON.stringify({
        requestsPerMonth,
        vendorsPerRequest: 20,
        relayedMessages: 100_000,
        aiSuggestions: 100_000,
        standingAlerts: 10,
        whatsappEnabled: true,
        bookingFeeWaived: true,
        autopilotEnabled: true,
      }),
    ],
  );
  await assignPlan(admin, userId, { mode: 'buyer', planId, version: 1 });
}
