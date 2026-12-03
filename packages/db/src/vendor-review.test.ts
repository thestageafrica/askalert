import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ADMIN_SIGNED_URL_SECONDS,
  BASE_REVIEW_CHECKS,
  REQUEST_INFO_ITEMS,
  approvalTiers,
  approveBlockers,
  canTickReviewChecks,
  canViewVendorFiles,
  canViewVendorIdentity,
  daysWaiting,
  describeApproveBlockers,
  describeMissingForAdmin,
  describeReviewError,
  getVendorDetail,
  listVendorQueue,
  messageHasPersonalData,
  openReviewChecks,
  requiredReviewChecks,
  reviewCheckLabel,
  reviewCheckNeeds,
  reviewVendorProfile,
  revealGuarantorPhone,
  selectableTiers,
  setVendorCheck,
  validRequestItems,
  vendorActionAllowed,
  vendorStatusLabel,
  type VendorReviewAction,
} from './index';
import type { AdminUiRole } from './admin-roles';

const ROLES: AdminUiRole[] = ['super_admin', 'operations', 'support', 'read_only'];
const ID = '11111111-1111-4111-8111-111111111111';

describe('who may do what', () => {
  it('approve, reject, suspend and unsuspend: super admin and operations only', () => {
    for (const action of ['approve', 'reject', 'suspend', 'unsuspend'] as VendorReviewAction[]) {
      expect(ROLES.filter((role) => vendorActionAllowed(role, action))).toEqual([
        'super_admin',
        'operations',
      ]);
    }
  });

  it('request info: support can too. read_only cannot', () => {
    expect(ROLES.filter((role) => vendorActionAllowed(role, 'request_info'))).toEqual([
      'super_admin',
      'operations',
      'support',
    ]);
  });

  it('read_only sees no files and no identity check. Support does', () => {
    expect(ROLES.filter(canViewVendorFiles)).toEqual(['super_admin', 'operations', 'support']);
    expect(ROLES.filter(canViewVendorIdentity)).toEqual(['super_admin', 'operations', 'support']);
  });

  it('only super admin and operations tick the checklist', () => {
    expect(ROLES.filter(canTickReviewChecks)).toEqual(['super_admin', 'operations']);
  });
});

describe('the checklist', () => {
  it('a person needs three checks', () => {
    expect(
      requiredReviewChecks({ entityType: 'individual', regulatedServiceRefs: [], presenceRequired: false }),
    ).toEqual([...BASE_REVIEW_CHECKS]);
  });

  it('a business adds the registration check', () => {
    expect(
      requiredReviewChecks({ entityType: 'business', regulatedServiceRefs: [], presenceRequired: false }),
    ).toContain('business_registration_matches');
  });

  it('each regulated service adds one licence check, once', () => {
    const checks = requiredReviewChecks({
      entityType: 'individual',
      regulatedServiceRefs: ['home/gas', 'home/electrics', 'home/gas'],
      presenceRequired: false,
    });
    expect(checks.filter((key) => key.startsWith('licence:'))).toEqual([
      'licence:home/gas',
      'licence:home/electrics',
    ]);
  });

  it('presence checks add address, guarantor and work sample', () => {
    const checks = requiredReviewChecks({
      entityType: 'individual',
      regulatedServiceRefs: [],
      presenceRequired: true,
    });
    expect(checks).toEqual(
      expect.arrayContaining(['proof_of_address_matches', 'guarantor_reached', 'work_sample_reviewed']),
    );
  });

  it('open checks are the ones not ticked, in A to Z order', () => {
    expect(openReviewChecks([...BASE_REVIEW_CHECKS], ['selfie_holds_id'])).toEqual([
      'id_matches_name',
      'passport_photo_present',
    ]);
    expect(openReviewChecks([...BASE_REVIEW_CHECKS], [...BASE_REVIEW_CHECKS])).toEqual([]);
  });

  it('a tick for something no longer required does not matter', () => {
    expect(openReviewChecks(['id_matches_name'], ['id_matches_name', 'old_check'])).toEqual([]);
  });

  it('says what must be typed in when ticking', () => {
    expect(reviewCheckNeeds('guarantor_reached')).toBe('call_date');
    expect(reviewCheckNeeds('licence:home/gas')).toBe('licence_number');
    expect(reviewCheckNeeds('id_matches_name')).toBeNull();
  });

  it('labels are plain English and name the service for a licence', () => {
    expect(reviewCheckLabel('id_matches_name')).toMatch(/matches the name/);
    expect(reviewCheckLabel('licence:home/gas', () => 'Gas fitting')).toBe(
      'The licence for Gas fitting is real and in date',
    );
    expect(reviewCheckLabel('licence:home/gas')).toBe('The licence is real and in date');
    expect(reviewCheckLabel('weird')).toBe('weird');
  });
});

describe('approval tiers follow the evidence', () => {
  it('a person gets phone and id by default', () => {
    expect(approvalTiers('individual')).toEqual({ ok: true, tiers: ['phone', 'id'] });
  });

  it('a business gets phone, id and business by default', () => {
    expect(approvalTiers('business')).toEqual({ ok: true, tiers: ['phone', 'id', 'business'] });
  });

  it('an admin may give less than the evidence', () => {
    expect(approvalTiers('business', 'id')).toEqual({ ok: true, tiers: ['phone', 'id'] });
    expect(approvalTiers('business', 'phone')).toEqual({ ok: true, tiers: ['phone'] });
  });

  it('trusted is refused for everyone', () => {
    expect(approvalTiers('individual', 'trusted')).toEqual({ ok: false, error: 'tier_not_available' });
    expect(approvalTiers('business', 'trusted')).toEqual({ ok: false, error: 'tier_not_available' });
  });

  it('a person cannot get the business tier', () => {
    expect(approvalTiers('individual', 'business')).toEqual({ ok: false, error: 'tier_not_supported' });
  });

  it('the picker never offers trusted', () => {
    expect(selectableTiers('individual')).toEqual(['phone', 'id']);
    expect(selectableTiers('business')).toEqual(['phone', 'id', 'business']);
  });
});

describe('approve is blocked until everything is in', () => {
  it('no blockers when nothing is missing, no file blocks and the checklist is done', () => {
    expect(approveBlockers({ missingItems: [], documentBlockers: [], openChecks: [] })).toEqual([]);
  });

  it('lists the three gates in order', () => {
    const blockers = approveBlockers({
      missingItems: ['doc:passport_photo'],
      documentBlockers: [{ reason: 'scanning' }, { reason: 'scanning' }, { reason: 'rejected' }],
      openChecks: ['selfie_holds_id', 'id_matches_name'],
    });
    expect(blockers.map((blocker) => blocker.kind)).toEqual(['missing', 'files', 'checklist']);
    expect(blockers[1]).toEqual({ kind: 'files', reasons: ['rejected', 'scanning'] });
    expect(blockers[2]).toEqual({ kind: 'checklist', keys: ['id_matches_name', 'selfie_holds_id'] });
  });

  it('describes each blocker in plain English', () => {
    const lines = describeApproveBlockers(
      approveBlockers({
        missingItems: ['doc:passport_photo', 'face_check'],
        documentBlockers: [{ reason: 'scanning' }],
        openChecks: ['id_matches_name'],
      }),
    );
    expect(lines).toEqual([
      'Still missing: Passport photo, Face check.',
      'A file is still being scanned.',
      'Checklist still open: The ID matches the name on the profile.',
    ]);
  });

  it('describes every missing code the database can send', () => {
    const lines = describeMissingForAdmin([
      'display_name',
      'legal_name',
      'date_of_birth',
      'home_address',
      'business_name',
      'business_address',
      'id_number',
      'categories',
      'areas',
      'weekly_hours',
      'rate_cards',
      'rc_or_bn_number',
      'guarantor_name',
      'guarantor_relationship',
      'guarantor_phone',
      'face_check',
      'doc:government_id',
      'doc:live_face',
      'licence:home/gas:permit',
    ]);
    expect(lines).toContain('Licence document (permit) for home/gas');
    expect(lines.every((line) => line.length > 0 && !/^[a-z_]+$/.test(line))).toBe(true);
  });
});

describe('messages to the vendor', () => {
  it('refuses phone numbers, ID numbers and emails', () => {
    expect(messageHasPersonalData('Call me on 0801 234 5678')).toBe(true);
    expect(messageHasPersonalData('Your NIN 12345678901 is wrong')).toBe(true);
    expect(messageHasPersonalData('Write to ada@example.com')).toBe(true);
  });

  it('allows dates, amounts and ordinary words', () => {
    expect(messageHasPersonalData('Please upload by 12/05/2026.')).toBe(false);
    expect(messageHasPersonalData('The fee is 250,000 naira.')).toBe(false);
    expect(messageHasPersonalData('Your photo is blurry. Please send a clear one.')).toBe(false);
  });

  it('accepts known items and refuses anything else', () => {
    expect(validRequestItems(REQUEST_INFO_ITEMS.map((item) => item.code))).toBe(true);
    expect(validRequestItems(['licence:home/gas:permit'])).toBe(true);
    expect(validRequestItems([])).toBe(false);
    expect(validRequestItems(['DROP TABLE'])).toBe(false);
    expect(validRequestItems(Array.from({ length: 31 }, () => 'legal_name'))).toBe(false);
  });
});

describe('days waiting', () => {
  const now = new Date('2026-06-10T12:00:00.000Z');

  it('counts whole days', () => {
    expect(daysWaiting('2026-06-07T10:00:00.000Z', now)).toBe(3);
    expect(daysWaiting('2026-06-10T00:00:00.000Z', now)).toBe(0);
  });

  it('is never negative and handles no date', () => {
    expect(daysWaiting('2026-06-12T00:00:00.000Z', now)).toBe(0);
    expect(daysWaiting(null, now)).toBeNull();
    expect(daysWaiting('not a date', now)).toBeNull();
  });
});

describe('plain-English text', () => {
  it('labels every queue status', () => {
    expect(vendorStatusLabel('pending_review')).toBe('Waiting for review');
    expect(vendorStatusLabel('needs_info')).toBe('Waiting for the vendor');
    expect(vendorStatusLabel('nonsense')).toBe('Unknown');
  });

  it('turns database errors into plain English', () => {
    expect(describeReviewError('not_authorised')).toBe('Your role cannot do this.');
    expect(describeReviewError('incomplete:doc:passport_photo,face_check')).toBe(
      'The vendor has not finished. Still missing: Passport photo, Face check.',
    );
    expect(describeReviewError('document_blockers:scanning,rejected')).toBe(
      'A file is still being scanned. A file was rejected by the scanner.',
    );
    expect(describeReviewError('checklist_open:id_matches_name')).toMatch(/Finish the checklist first/);
    expect(describeReviewError('message_has_personal_data')).toMatch(/phone numbers/);
    expect(describeReviewError('something odd')).toBe('We could not do that. Please try again.');
  });
});

describe('the signed link', () => {
  it('lasts 5 minutes', () => {
    expect(ADMIN_SIGNED_URL_SECONDS).toBe(300);
  });
});

describe('calls', () => {
  function client(data: unknown, error: { message: string } | null = null) {
    return { rpc: vi.fn().mockResolvedValue({ data, error }) };
  }

  const row = {
    id: ID,
    display_name: 'Ada',
    business_name: null,
    entity_type: 'individual',
    status: 'pending_review',
    category_slugs: ['plumbing'],
    area_slugs: ['lekki'],
    submitted_at: '2026-06-01T00:00:00Z',
    days_waiting: 2,
    identity_check_status: null,
  };

  it('lists the queue and checks the shape', async () => {
    const rpc = client([row]);
    const result = await listVendorQueue(rpc, { status: 'pending_review', entityType: null, category: null, area: null });
    expect(result).toEqual({ ok: true, value: [row] });
    expect(rpc.rpc).toHaveBeenCalledWith('admin_list_vendors', {
      p_status: 'pending_review',
      p_entity_type: null,
      p_category: null,
      p_area: null,
      p_limit: 200,
    });
  });

  it('refuses a queue reply in the wrong shape', async () => {
    const result = await listVendorQueue(client([{ id: 'x' }]), {
      status: null,
      entityType: null,
      category: null,
      area: null,
    });
    expect(result.ok).toBe(false);
  });

  it('turns an error into plain English', async () => {
    const result = await listVendorQueue(client(null, { message: 'permission denied' }), {
      status: null,
      entityType: null,
      category: null,
      area: null,
    });
    expect(result).toEqual({ ok: false, error: 'Your role cannot do this.' });
  });

  const detail = {
    id: ID,
    entity_type: 'individual',
    display_name: 'Ada',
    legal_name: 'Ada Obi',
    date_of_birth: '1990-01-01',
    home_address: '12 Admiralty Way',
    business_name: null,
    business_address: '',
    rc_or_bn_number: '',
    status: 'pending_review',
    verification_tiers: ['phone'],
    category_slugs: ['plumbing'],
    area_slugs: ['lekki'],
    weekly_hours: [{ day: 1, open: true, from: '09:00', to: '17:00' }],
    blackout_dates: [],
    type_slugs_by_category: {},
    service_slugs_by_category: { plumbing: ['x'] },
    service_rate_cards: [{ categorySlug: 'plumbing', serviceSlug: 'x', priceMinor: 500000 }],
    payout_status: 'not_started',
    payout: null,
    submitted_at: null,
    reviewed_at: null,
    review_reason: null,
    review_items: [],
    missing_items: [],
    required_checks: ['id_matches_name'],
    can_see_sensitive: false,
  };

  it('reads a read_only detail, which has no sensitive fields', async () => {
    const result = await getVendorDetail(client(detail), ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.identity_check_status).toBeUndefined();
      expect(result.value.guarantor).toBeUndefined();
      expect(result.value.checks).toBeUndefined();
    }
  });

  it('reads a full detail', async () => {
    const result = await getVendorDetail(
      client({
        ...detail,
        can_see_sensitive: true,
        identity_check_status: 'matched',
        guarantor: { name: 'Ada', relationship: 'sister', phone_last4: '5678' },
        checks: [],
        document_blockers: [{ document_id: ID, kind: 'passport_photo', reason: 'scanning' }],
      }),
      ID,
    );
    expect(result.ok).toBe(true);
  });

  it('survives odd hours and rate cards without failing the page', async () => {
    const result = await getVendorDetail(client({ ...detail, weekly_hours: 'oops', service_rate_cards: 7 }), ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.weekly_hours).toEqual([]);
      expect(result.value.service_rate_cards).toEqual([]);
    }
  });

  it('sends the checklist tick with the call date or licence number', async () => {
    const rpc = client(null);
    await setVendorCheck(rpc, { vendorProfileId: ID, key: 'guarantor_reached', done: true, callDate: '2026-06-01' });
    expect(rpc.rpc).toHaveBeenCalledWith('admin_set_vendor_check', {
      p_vendor_profile_id: ID,
      p_check_key: 'guarantor_reached',
      p_done: true,
      p_note: null,
      p_data: { call_date: '2026-06-01' },
    });
    await setVendorCheck(rpc, { vendorProfileId: ID, key: 'licence:home/gas', done: true, licenceNumber: 'LIC-1', note: ' seen ' });
    expect(rpc.rpc).toHaveBeenLastCalledWith('admin_set_vendor_check', {
      p_vendor_profile_id: ID,
      p_check_key: 'licence:home/gas',
      p_done: true,
      p_note: 'seen',
      p_data: { licence_number: 'LIC-1' },
    });
  });

  it('sends a review action and reads the new status', async () => {
    const rpc = client({ status: 'needs_info' });
    const result = await reviewVendorProfile(rpc, {
      vendorProfileId: ID,
      action: 'request_info',
      message: 'Please send a clearer photo',
      items: ['doc:passport_photo'],
    });
    expect(result).toEqual({ ok: true, value: { status: 'needs_info' } });
    expect(rpc.rpc).toHaveBeenCalledWith('admin_review_vendor', {
      p_vendor_id: ID,
      p_action: 'request_info',
      p_reason: '',
      p_message: 'Please send a clearer photo',
      p_tier: null,
      p_items: ['doc:passport_photo'],
    });
  });

  it('shows a plain message when approve is blocked', async () => {
    const result = await reviewVendorProfile(client(null, { message: 'checklist_open:id_matches_name' }), {
      vendorProfileId: ID,
      action: 'approve',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/Finish the checklist first/);
    }
  });

  it('reveals the guarantor phone only with a reason, and says so when it is missing', async () => {
    expect(await revealGuarantorPhone(client('+2348012345678'), ID, 'Calling to confirm')).toEqual({
      ok: true,
      value: '+2348012345678',
    });
    const refused = await revealGuarantorPhone(client(null, { message: 'reason_required' }), ID, '');
    expect(refused).toEqual({ ok: false, error: 'Add a reason of at least 5 characters.' });
  });
});

/**
 * The same rules are in SQL. These checks read the migration so the two cannot drift apart.
 * The real proof is `pnpm verify:db`, which runs the SQL.
 */
const migration = readFileSync(
  join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20260362000001_admin_vendor_review.sql'),
  'utf8',
);

describe('the migration matches these rules', () => {
  const approveBlock = /if p_action in \('approve', 'reject', 'suspend', 'unsuspend'\) then\s+if not public\.has_admin_role\(array\['admin_super', 'admin_operations'\]\)/;

  it('approve, reject, suspend and unsuspend need super admin or operations', () => {
    expect(migration).toMatch(approveBlock);
  });

  it('request info also allows support, and nobody else', () => {
    expect(migration).toMatch(
      /elsif p_action = 'request_info' then\s+if not public\.has_admin_role\(array\['admin_super', 'admin_operations', 'admin_support'\]\)/,
    );
  });

  it('files need super admin, operations or support', () => {
    const matches = migration.match(
      /has_admin_role\(array\['admin_super', 'admin_operations', 'admin_support'\]\)/g,
    );
    expect((matches ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('approve runs the requirement, file and checklist gates in this order', () => {
    const missing = migration.indexOf('vendor_requirements_met(p_vendor_id)');
    const files = migration.indexOf('vendor_document_approval_blockers(p_vendor_id)');
    const checklist = migration.indexOf('vendor_review_open_checks(p_vendor_id)');
    expect(missing).toBeGreaterThan(0);
    expect(files).toBeGreaterThan(missing);
    expect(checklist).toBeGreaterThan(files);
  });

  it('only the three evidence tiers are allowed. trusted is not', () => {
    expect(migration).toContain("if v_requested not in ('phone', 'id', 'business') then");
    expect(migration).toContain("if v_requested = 'business' and v_profile.entity_type::text <> 'business' then");
  });

  it('uses the same personal-data pattern', () => {
    expect(migration).toContain("v_message ~ '[0-9][0-9 -]{8,}[0-9]'");
    expect(migration).toContain("position('@' in v_message) > 0");
  });

  it('uses the same item pattern', () => {
    expect(migration).toContain(
      "'^(doc:[a-z_]+|licence:[a-z0-9-]{1,60}/[a-z0-9-]{1,80}:[a-z0-9-]{1,80}|[a-z_]{2,40})$'",
    );
  });

  it('the signed link lasts 300 seconds', () => {
    expect(migration).toContain("'expires_in_seconds', 300");
  });

  it('every action writes an audit row with the admin, before and after', () => {
    expect(migration).toContain("'vendor_' || p_action");
    expect(migration).toContain("'from', v_from");
    expect(migration).toContain("'to', v_to");
  });

  it('the old unsafe functions are dropped', () => {
    expect(migration).toContain('drop function if exists public.admin_review_vendor(uuid, text, text, text, text);');
    expect(migration).toContain('drop function if exists public.admin_list_pending_vendors();');
  });

  it('the review table is closed to everyone but the functions', () => {
    expect(migration).toContain('revoke all on public.vendor_review_checks from public, anon, authenticated;');
  });

  it('a suspended vendor gets no new leads', () => {
    expect(migration).toContain("return jsonb_build_object('ok', false, 'reason', 'vendor_not_approved');");
  });

  it('appends to text arrays with a text cast', () => {
    const appends = migration.match(/v_checks := v_checks \|\| .+;/g) ?? [];
    expect(appends.length).toBeGreaterThan(0);
    for (const line of appends) {
      expect(line).toMatch(/::text;$/);
    }
  });
});
