import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_IDENTITY_MISMATCHES } from './identity-check-run';
import {
  DEFAULT_PRESENCE_RULES,
  EMPTY_PRESENCE_RULES,
  anyPresenceRequired,
  canChangePresenceChecks,
  canChangeVerificationSettings,
  canRevealGuarantorPhone,
  canSaveFaceCheckMode,
  describeMissingItems,
  documentRequirementKey,
  faceCheckRequired,
  identityCheckDone,
  missingVerificationItems,
  normalizePhoneE164,
  onboardingLiveFaceRequired,
  presenceChecksRequired,
  presenceChecksSource,
  presenceRulesFromRows,
  serviceRef,
  serviceRuleFactsFromSeed,
  type PresenceRules,
  type ServiceRuleFacts,
  type VerificationDocument,
  type VerificationInput,
  type VerificationSelectedService,
} from './vendor-verification';

const NOW = new Date('2026-12-02T10:00:00.000Z');

const NONE: ServiceRuleFacts = { inspectionType: null, regulated: false, requiredDocuments: [] };
const HOME_VISIT: ServiceRuleFacts = {
  inspectionType: 'home_visit',
  regulated: false,
  requiredDocuments: [],
};

function doc(kind: string, extra: Partial<VerificationDocument> = {}): VerificationDocument {
  return { kind, status: 'clean', expiresAt: null, ...extra };
}

const BASE_DOCS = [
  doc('government_id'),
  doc('selfie_with_id'),
  doc('passport_photo'),
  doc('live_face', { capturePurpose: 'onboarding' }),
];

const PRESENCE_DOCS = [doc('guarantor_id'), doc('proof_of_address'), doc('work_sample')];

const GUARANTOR = { name: 'Ada Obi', relationship: 'Sister', hasPhone: true };
const NO_GUARANTOR = { name: '', relationship: '', hasPhone: false };

function input(overrides: Partial<VerificationInput> = {}): VerificationInput {
  return {
    entityType: 'individual',
    homeAddress: '12 Admiralty Way, Lekki',
    rcOrBnNumber: '',
    guarantor: NO_GUARANTOR,
    services: [],
    documents: BASE_DOCS,
    rules: DEFAULT_PRESENCE_RULES,
    now: NOW,
    ...overrides,
  };
}

function service(
  categorySlug: string,
  serviceSlug: string,
  facts: ServiceRuleFacts | null,
): VerificationSelectedService {
  return { categorySlug, serviceSlug, facts };
}

describe('both vendor types', () => {
  it('a plumber with only an ID and a selfie is not complete', () => {
    const missing = missingVerificationItems(
      input({
        services: [service('home-care', 'plumbing', HOME_VISIT)],
        documents: [doc('government_id'), doc('selfie_with_id')],
      }),
    );
    expect(missing).toEqual(
      expect.arrayContaining([
        'doc:passport_photo',
        'doc:live_face',
        'guarantor_name',
        'guarantor_phone',
        'doc:guarantor_id',
        'doc:proof_of_address',
        'doc:work_sample',
      ]),
    );
  });

  it('needs a separate passport photo', () => {
    const missing = missingVerificationItems(
      input({ documents: BASE_DOCS.filter((d) => d.kind !== 'passport_photo') }),
    );
    expect(missing).toEqual(['doc:passport_photo']);
  });

  it('needs a typed home address', () => {
    expect(missingVerificationItems(input({ homeAddress: '   ' }))).toEqual(['home_address']);
  });

  it('is complete with the four base documents when nothing needs a visit', () => {
    expect(missingVerificationItems(input())).toEqual([]);
  });

  it('a live face taken for an inspection does not count for onboarding', () => {
    const docs = [...BASE_DOCS.filter((d) => d.kind !== 'live_face'), doc('live_face', { capturePurpose: 'inspection' })];
    expect(missingVerificationItems(input({ documents: docs }))).toEqual(['doc:live_face']);
  });
});

describe('the camera live face and the identity check switch', () => {
  const noFace = BASE_DOCS.filter((d) => d.kind !== 'live_face');

  it('is required when the identity check is off', () => {
    expect(missingVerificationItems(input({ documents: noFace }))).toEqual(['doc:live_face']);
    expect(
      missingVerificationItems(input({ documents: noFace, identityCheck: { on: false } })),
    ).toEqual(['doc:live_face']);
  });

  it('is not asked for when the identity check is on. The face check is asked for instead', () => {
    expect(
      missingVerificationItems(input({ documents: noFace, identityCheck: { on: true } })),
    ).toEqual(['face_check']);
  });

  it('is required for a vendor who has not finished the check', () => {
    expect(onboardingLiveFaceRequired(false, 'self_declared')).toBe(true);
    expect(onboardingLiveFaceRequired(false)).toBe(true);
    expect(onboardingLiveFaceRequired(false, 'mismatch')).toBe(true);
    expect(onboardingLiveFaceRequired(true, 'self_declared')).toBe(false);
  });

  it('is not asked for again from a vendor who finished the check, if the switch goes off', () => {
    for (const status of ['manual', 'matched', 'mismatch_final']) {
      expect(onboardingLiveFaceRequired(false, status)).toBe(false);
      expect(
        missingVerificationItems(input({ documents: noFace, identityCheck: { on: false, status } })),
      ).toEqual([]);
    }
  });

  it('the other documents are still required when the identity check is on', () => {
    const docs = noFace.filter((d) => d.kind !== 'government_id');
    expect(
      missingVerificationItems(input({ documents: docs, identityCheck: { on: true } })),
    ).toEqual(['doc:government_id', 'face_check']);
  });
});

describe('the face check is required to submit when the identity check is on', () => {
  it('is required until it is finished', () => {
    expect(faceCheckRequired(true, 'self_declared')).toBe(true);
    expect(faceCheckRequired(true)).toBe(true);
    expect(faceCheckRequired(true, 'mismatch')).toBe(true);
  });

  it('is finished when it matched, was left for an admin, or mismatched twice', () => {
    for (const status of ['matched', 'manual', 'mismatch_final']) {
      expect(identityCheckDone(status)).toBe(true);
      expect(faceCheckRequired(true, status)).toBe(false);
    }
  });

  it('a first mismatch is not finished, because the vendor can try once more', () => {
    expect(identityCheckDone('mismatch')).toBe(false);
    expect(identityCheckDone('self_declared')).toBe(false);
  });

  it('is never required when the identity check is off', () => {
    for (const status of ['self_declared', 'mismatch', 'matched']) {
      expect(faceCheckRequired(false, status)).toBe(false);
    }
    expect(missingVerificationItems(input({ identityCheck: { on: false } }))).toEqual([]);
  });

  it('blocks submit with the face check as the only thing missing', () => {
    expect(
      missingVerificationItems(input({ identityCheck: { on: true, status: 'self_declared' } })),
    ).toEqual(['face_check']);
  });

  it('lets a vendor who matched submit', () => {
    expect(
      missingVerificationItems(input({ identityCheck: { on: true, status: 'matched' } })),
    ).toEqual([]);
  });

  it('lets a vendor whose check was left for an admin submit', () => {
    for (const status of ['manual', 'mismatch_final']) {
      expect(missingVerificationItems(input({ identityCheck: { on: true, status } }))).toEqual([]);
    }
  });

  it('keeps a vendor with one mismatch from submitting until they try again', () => {
    expect(
      missingVerificationItems(input({ identityCheck: { on: true, status: 'mismatch' } })),
    ).toEqual(['face_check']);
  });

  it('says so in plain English', () => {
    expect(describeMissingItems(['face_check'])).toEqual(['your face check']);
  });
});

describe('registered business', () => {
  const business = (overrides: Partial<VerificationInput> = {}) =>
    input({
      entityType: 'business',
      rcOrBnNumber: 'RC1234567',
      documents: [...BASE_DOCS, doc('business_registration'), doc('business_address_proof')],
      ...overrides,
    });

  it('is complete with the number and both documents', () => {
    expect(missingVerificationItems(business())).toEqual([]);
  });

  it('is not complete without an RC or BN number', () => {
    expect(missingVerificationItems(business({ rcOrBnNumber: ' ' }))).toEqual(['rc_or_bn_number']);
  });

  it('needs the registration and the address proof', () => {
    const missing = missingVerificationItems(business({ documents: BASE_DOCS }));
    expect(missing).toEqual(['doc:business_registration', 'doc:business_address_proof']);
  });

  it('an individual is never asked for business items', () => {
    const missing = missingVerificationItems(input());
    expect(missing.some((item) => item.includes('business') || item === 'rc_or_bn_number')).toBe(false);
  });
});

describe('presence checks', () => {
  it('a home-lessons tutor is asked for a guarantor, proof of address and a work sample', () => {
    const missing = missingVerificationItems(
      input({ services: [service('tutors', 'home-lessons', NONE)] }),
    );
    expect(missing).toEqual([
      'guarantor_name',
      'guarantor_relationship',
      'guarantor_phone',
      'doc:guarantor_id',
      'doc:proof_of_address',
      'doc:work_sample',
    ]);
  });

  it('an online-lessons tutor is not asked', () => {
    expect(
      missingVerificationItems(input({ services: [service('tutors', 'online-lessons', NONE)] })),
    ).toEqual([]);
  });

  it('is complete with the guarantor and the three files', () => {
    const missing = missingVerificationItems(
      input({
        services: [service('tutors', 'home-lessons', NONE)],
        guarantor: GUARANTOR,
        documents: [...BASE_DOCS, ...PRESENCE_DOCS],
      }),
    );
    expect(missing).toEqual([]);
  });

  it('needs at least one work sample', () => {
    const missing = missingVerificationItems(
      input({
        services: [service('home-care', 'plumbing', HOME_VISIT)],
        guarantor: GUARANTOR,
        documents: [...BASE_DOCS, doc('guarantor_id'), doc('proof_of_address')],
      }),
    );
    expect(missing).toEqual(['doc:work_sample']);
  });

  it('a whole beauty-at-home category is on, a security category is on', () => {
    expect(presenceChecksRequired('beauty-at-home', 'hair', NONE, DEFAULT_PRESENCE_RULES)).toBe(true);
    expect(presenceChecksRequired('security', 'cctv-monitoring', NONE, DEFAULT_PRESENCE_RULES)).toBe(true);
  });

  it('events, tailoring and car rental are off', () => {
    for (const [category, slug] of [
      ['events', 'catering'],
      ['tailoring', 'custom-tailoring'],
      ['auto-services', 'car-rental-with-driver'],
    ] as const) {
      expect(presenceChecksRequired(category, slug, NONE, DEFAULT_PRESENCE_RULES)).toBe(false);
    }
  });

  it('a workshop diagnostic is off by default', () => {
    const facts: ServiceRuleFacts = { ...NONE, inspectionType: 'workshop_diagnostic' };
    expect(presenceChecksRequired('auto-services', 'car-ac', facts, DEFAULT_PRESENCE_RULES)).toBe(false);
  });

  it('home visits and site measures are on by default', () => {
    expect(presenceChecksRequired('home-care', 'plumbing', HOME_VISIT, EMPTY_PRESENCE_RULES)).toBe(true);
    const measure: ServiceRuleFacts = { ...NONE, inspectionType: 'site_measure' };
    expect(presenceChecksRequired('carpentry', 'flooring', measure, EMPTY_PRESENCE_RULES)).toBe(true);
  });

  it('a service setting wins over the category setting', () => {
    const rules: PresenceRules = {
      categories: { security: true },
      services: { [serviceRef('security', 'cctv-monitoring')]: false },
    };
    expect(presenceChecksRequired('security', 'cctv-monitoring', NONE, rules)).toBe(false);
    expect(presenceChecksRequired('security', 'guards', NONE, rules)).toBe(true);
  });

  it('a category setting wins over the default', () => {
    const rules: PresenceRules = { categories: { 'home-care': false }, services: {} };
    expect(presenceChecksRequired('home-care', 'plumbing', HOME_VISIT, rules)).toBe(false);
  });

  it('a null switch means use the default', () => {
    const rules: PresenceRules = { categories: {}, services: { 'home-care/plumbing': null } };
    expect(presenceChecksRequired('home-care', 'plumbing', HOME_VISIT, rules)).toBe(true);
  });

  it('switching presence checks off for a service removes the requirement', () => {
    const picked = [service('home-care', 'plumbing', HOME_VISIT)];
    const on = missingVerificationItems(input({ services: picked, rules: EMPTY_PRESENCE_RULES }));
    expect(on).toContain('doc:guarantor_id');

    const off: PresenceRules = { categories: {}, services: { 'home-care/plumbing': false } };
    expect(missingVerificationItems(input({ services: picked, rules: off }))).toEqual([]);
    expect(anyPresenceRequired(picked, off)).toBe(false);
  });

  it('one service that needs checks is enough, even next to one that does not', () => {
    const picked = [
      service('tutors', 'online-lessons', NONE),
      service('tutors', 'home-lessons', NONE),
    ];
    expect(anyPresenceRequired(picked, DEFAULT_PRESENCE_RULES)).toBe(true);
  });
});

describe('switch source and rows', () => {
  it('says where the answer came from', () => {
    const rules: PresenceRules = {
      categories: { security: true },
      services: { 'security/cctv-monitoring': false },
    };
    expect(presenceChecksSource('security', 'cctv-monitoring', rules)).toBe('service');
    expect(presenceChecksSource('security', 'guards', rules)).toBe('category');
    expect(presenceChecksSource('events', 'catering', rules)).toBe('default');
    expect(
      presenceChecksSource('events', 'catering', { categories: {}, services: { 'events/catering': null } }),
    ).toBe('default');
  });

  it('builds rules from table rows', () => {
    const rules = presenceRulesFromRows(
      [{ category_slug: 'security', presence_checks: true }],
      [
        { category_slug: 'tutors', service_slug: 'home-lessons', presence_checks: true },
        { category_slug: 'tutors', service_slug: 'online-lessons', presence_checks: null },
        { category_slug: 'tutors', presence_checks: false },
      ],
    );
    expect(rules).toEqual({
      categories: { security: true },
      services: { 'tutors/home-lessons': true, 'tutors/online-lessons': null },
    });
  });

  it('reads service facts from a catalog seed', () => {
    expect(
      serviceRuleFactsFromSeed({
        inspection_type: 'home_visit',
        regulated: true,
        required_documents: ['Valid firearms licence'],
      }),
    ).toEqual({
      inspectionType: 'home_visit',
      regulated: true,
      requiredDocuments: [{ key: 'valid-firearms-licence', label: 'Valid firearms licence' }],
    });
    expect(serviceRuleFactsFromSeed({})).toEqual({
      inspectionType: null,
      regulated: false,
      requiredDocuments: [],
    });
  });
});

describe('regulated services', () => {
  const armed: ServiceRuleFacts = {
    inspectionType: null,
    regulated: true,
    requiredDocuments: [
      { key: 'valid-firearms-licence', label: 'Valid firearms licence' },
      { key: 'police-approval-letter', label: 'Police approval letter' },
    ],
  };
  const rules = EMPTY_PRESENCE_RULES;

  it('asks for one file per required document, not a shared slot', () => {
    const missing = missingVerificationItems(
      input({ services: [service('security', 'armed-escort', armed)], rules }),
    );
    expect(missing).toEqual([
      'licence:security/armed-escort:valid-firearms-licence',
      'licence:security/armed-escort:police-approval-letter',
    ]);
  });

  it('one file cannot cover two documents', () => {
    const missing = missingVerificationItems(
      input({
        services: [service('security', 'armed-escort', armed)],
        rules,
        documents: [
          ...BASE_DOCS,
          doc('licence', {
            serviceRef: 'security/armed-escort',
            requirementKey: 'valid-firearms-licence',
          }),
        ],
      }),
    );
    expect(missing).toEqual(['licence:security/armed-escort:police-approval-letter']);
  });

  it('a licence for another service does not count', () => {
    const missing = missingVerificationItems(
      input({
        services: [service('security', 'armed-escort', armed)],
        rules,
        documents: [
          ...BASE_DOCS,
          doc('licence', { serviceRef: 'home-care/electrical', requirementKey: 'valid-firearms-licence' }),
        ],
      }),
    );
    expect(missing).toHaveLength(2);
  });

  it('is complete with every document', () => {
    const missing = missingVerificationItems(
      input({
        services: [service('security', 'armed-escort', armed)],
        rules,
        documents: [
          ...BASE_DOCS,
          doc('licence', { serviceRef: 'security/armed-escort', requirementKey: 'valid-firearms-licence' }),
          doc('licence', { serviceRef: 'security/armed-escort', requirementKey: 'police-approval-letter' }),
        ],
      }),
    );
    expect(missing).toEqual([]);
  });

  it('the key matches the seeded text', () => {
    expect(documentRequirementKey('Valid firearms licence')).toBe('valid-firearms-licence');
    expect(documentRequirementKey('  Electrical trade evidence! ')).toBe('electrical-trade-evidence');
  });
});

describe('expiry and rejected files', () => {
  it('an expired file does not count', () => {
    const docs = [
      doc('government_id', { expiresAt: '2026-12-01T00:00:00.000Z' }),
      ...BASE_DOCS.filter((d) => d.kind !== 'government_id'),
    ];
    expect(missingVerificationItems(input({ documents: docs }))).toEqual(['doc:government_id']);
  });

  it('a file that expires later still counts', () => {
    const docs = [
      doc('government_id', { expiresAt: '2027-12-01T00:00:00.000Z' }),
      ...BASE_DOCS.filter((d) => d.kind !== 'government_id'),
    ];
    expect(missingVerificationItems(input({ documents: docs }))).toEqual([]);
  });

  it('a rejected or unfinished file does not count', () => {
    for (const status of ['rejected', 'pending_upload', 'expired']) {
      const docs = [doc('government_id', { status }), ...BASE_DOCS.filter((d) => d.kind !== 'government_id')];
      expect(missingVerificationItems(input({ documents: docs }))).toEqual(['doc:government_id']);
    }
  });

  it('a file not yet scanned still counts. A person checks it.', () => {
    for (const status of ['uploaded', 'scanning', 'scan_not_configured', 'clean']) {
      const docs = [doc('government_id', { status }), ...BASE_DOCS.filter((d) => d.kind !== 'government_id')];
      expect(missingVerificationItems(input({ documents: docs }))).toEqual([]);
    }
  });
});

describe('plain English', () => {
  it('lists what is missing without codes', () => {
    const lines = describeMissingItems(
      ['doc:passport_photo', 'guarantor_phone', 'licence:security/armed-escort:valid-firearms-licence'],
      {
        serviceName: () => 'Armed escort',
        documentLabel: () => 'Valid firearms licence',
      },
    );
    expect(lines).toEqual([
      'a passport photo',
      'your guarantor’s phone number',
      'Valid firearms licence for Armed escort',
    ]);
  });

  it('skips a code it does not know', () => {
    expect(describeMissingItems(['something_else'])).toEqual([]);
  });
});

describe('guarantor phone', () => {
  it('turns a Nigerian number into E.164', () => {
    expect(normalizePhoneE164('0803 123 4567')).toBe('+2348031234567');
    expect(normalizePhoneE164('+234 803 123 4567')).toBe('+2348031234567');
    expect(normalizePhoneE164('2348031234567')).toBe('+2348031234567');
  });

  it('refuses a number that is not valid', () => {
    expect(normalizePhoneE164('12345')).toBeNull();
    expect(normalizePhoneE164('080312345')).toBeNull();
    expect(normalizePhoneE164('+0123456789')).toBeNull();
    expect(normalizePhoneE164('call me')).toBeNull();
  });
});

describe('who can change what', () => {
  it('presence checks: super admin and operations only', () => {
    expect(canChangePresenceChecks('admin_super')).toBe(true);
    expect(canChangePresenceChecks('admin_operations')).toBe(true);
    expect(canChangePresenceChecks('admin_support')).toBe(false);
    expect(canChangePresenceChecks('admin_readonly')).toBe(false);
  });

  it('verification settings: super admin only', () => {
    expect(canChangeVerificationSettings('admin_super')).toBe(true);
    expect(canChangeVerificationSettings('admin_operations')).toBe(false);
  });

  it('the guarantor number can be revealed by super, operations and support', () => {
    expect(canRevealGuarantorPhone('admin_support')).toBe(true);
    expect(canRevealGuarantorPhone('admin_readonly')).toBe(false);
  });

  it('only manual face review can be saved', () => {
    expect(canSaveFaceCheckMode('manual')).toBe(true);
    expect(canSaveFaceCheckMode('auto')).toBe(false);
  });
});

/**
 * The SQL and this file must agree. These read the migration.
 */
const migration = readFileSync(
  join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20260361000001_vendor_verification_rules.sql'),
  'utf8',
);
const identityMigration = readFileSync(
  join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20260358000001_vendor_profile_persistence.sql'),
  'utf8',
);
const checkMigration = readFileSync(
  join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20260361000002_vendor_identity_check_inputs.sql'),
  'utf8',
);

describe('array appends in the vendor SQL', () => {
  // `text[] || 'literal'` makes Postgres read the literal as an array and fail with
  // "malformed array literal". The text cast avoids it. Found by running the migrations for real.
  it('always cast a literal appended to the missing list', () => {
    for (const sql of [migration, identityMigration]) {
      const uncast = sql.match(/^\s*(?:v_missing|missing) := (?:v_missing|missing) \|\| '[^']+';/gm);
      expect(uncast).toBeNull();
    }
  });
});

describe('the SQL matches', () => {
  it('seeds the same switches', () => {
    expect(migration).toContain("values ('beauty-at-home', true), ('security', true)");
    expect(migration).toContain("category_slug = 'tutors' and service_slug = 'home-lessons'");
    expect(DEFAULT_PRESENCE_RULES.categories).toEqual({ 'beauty-at-home': true, security: true });
    expect(DEFAULT_PRESENCE_RULES.services).toEqual({ 'tutors/home-lessons': true });
  });

  it('uses the same default inspection types', () => {
    expect(migration).toContain("in ('home_visit', 'site_measure')");
  });

  it('submit and approve use one list', () => {
    expect(migration).toContain('v_missing := public.vendor_requirements_met(v_profile.id);');
  });

  it('presence checks can only be changed by super admin and operations', () => {
    const block = migration.slice(migration.indexOf('create or replace function public.set_presence_checks'));
    expect(block).toContain("has_admin_role(array['admin_super', 'admin_operations'])");
  });

  it('settings can only be changed by super admin', () => {
    const block = migration.slice(migration.indexOf('create or replace function public.set_verification_setting'));
    expect(block).toContain("has_admin_role(array['admin_super'])");
  });

  it('turning presence checks off deletes nothing', () => {
    const block = migration.slice(
      migration.indexOf('create or replace function public.set_presence_checks'),
      migration.indexOf('-- 7. Super admin settings'),
    );
    expect(block).not.toMatch(/delete\s+from/i);
  });

  it('the identity check default is off', () => {
    expect(migration).toContain("('verification.identity_check_enabled', '{\"enabled\": false}'::jsonb)");
    expect(migration).toContain("('verification.face_check_mode', '{\"mode\": \"manual\"}'::jsonb)");
  });

  it('the guarantor phone is encrypted and revealed only with a reason and an audit row', () => {
    expect(migration).toContain('pgp_sym_encrypt(p_phone, v_key)');
    const reveal = migration.slice(migration.indexOf('create or replace function public.admin_reveal_guarantor_phone'));
    expect(reveal).toContain("raise exception 'reason_required'");
    expect(reveal).toContain("'guarantor_phone_revealed'");
  });
});

describe('the NIN or BVN stays on the server', () => {
  it('is stored encrypted in the private schema', () => {
    expect(identityMigration).toContain('create table if not exists private.vendor_identity_numbers');
    expect(identityMigration).toContain('ciphertext bytea not null');
    expect(identityMigration).toContain('pgp_sym_encrypt(v_digits, v_key)');
  });

  it('is never granted to the client', () => {
    expect(identityMigration).toContain('revoke all on all tables in schema private from public, anon, authenticated;');
    expect(identityMigration).not.toMatch(/grant\s+select\s+on[^;]*private\./i);
  });

  it('leaves only the last 4 digits on the profile', () => {
    expect(identityMigration).toContain('nin_last4 = case when p_kind');
    expect(identityMigration).toContain('right(v_digits, 4)');
  });

  it('the identity check never writes the number', () => {
    const start = checkMigration.indexOf('create or replace function public.record_vendor_identity_check');
    expect(start).toBeGreaterThan(-1);
    const block = checkMigration.slice(start);
    expect(block).not.toMatch(/vendor_identity_numbers/);
    expect(block).not.toMatch(/p_number/);
  });
});

describe('the identity check switch and the retry rule in SQL', () => {
  const requirements = () => {
    const start = migration.indexOf('create or replace function public.vendor_requirements_met');
    return migration.slice(start, migration.indexOf('revoke all on function public.vendor_requirements_met'));
  };

  it('asks for the camera live face only when the check is off and not finished', () => {
    const block = requirements();
    expect(block).toContain("select coalesce((value ->> 'enabled')::boolean, false) into v_identity_check_on");
    expect(block).toContain('if not coalesce(v_identity_check_on, false)');
    expect(block).toContain('and not v_identity_check_done');
    expect(block).toContain("d.kind::text = 'live_face'");
  });

  it('requires the face check to submit when the check is on and not finished', () => {
    const block = requirements();
    expect(block).toContain(
      "v_identity_check_done := v_profile.identity_check_status in ('matched', 'manual', 'mismatch_final');",
    );
    expect(block).toContain('if coalesce(v_identity_check_on, false) and not v_identity_check_done then');
    expect(block).toContain("v_missing := v_missing || 'face_check'::text;");
  });

  it('the finished statuses match the app rule', () => {
    for (const status of ['matched', 'manual', 'mismatch_final']) {
      expect(identityCheckDone(status)).toBe(true);
    }
    expect(identityCheckDone('mismatch')).toBe(false);
  });

  it('submit calls the same list and leaves the saved result alone', () => {
    const start = migration.indexOf('create or replace function public.submit_vendor_profile');
    const block = migration.slice(start, migration.indexOf('revoke all on function public.submit_vendor_profile'));
    expect(block).toContain('v_missing := public.vendor_requirements_met(v_profile.id);');
    expect(block).not.toContain('identity_check_status =');
    expect(block).not.toContain('v_identity_check_on');
  });

  it('allows the new status in the table check', () => {
    expect(migration).toContain(
      "check (identity_check_status in ('self_declared', 'matched', 'mismatch', 'mismatch_final', 'manual'))",
    );
  });

  it('a mismatch never changes the profile status. The second one saves mismatch_final', () => {
    const block = checkMigration.slice(checkMigration.indexOf('create or replace function public.record_vendor_identity_check'));
    expect(block).not.toMatch(/needs_info/);
    expect(block).not.toMatch(/\bstatus\s*=/);
    expect(block).toContain('set identity_check_status = v_status');
    expect(block).toContain('if v_mismatches >= 2 then');
    expect(block).toContain("v_status := 'mismatch_final';");
  });

  it('the SQL allows as many mismatches as the app', () => {
    expect(MAX_IDENTITY_MISMATCHES).toBe(2);
  });

  it('tells the server whether an ID number is saved', () => {
    const block = checkMigration.slice(checkMigration.indexOf('create or replace function public.vendor_identity_state'));
    expect(block).toContain('has_id_number boolean');
    expect(block).toContain('from private.vendor_identity_numbers n');
  });

  it('counts mismatches in a private table the client cannot read', () => {
    expect(checkMigration).toContain('create table if not exists private.vendor_identity_liveness');
    expect(checkMigration).toContain('mismatches integer not null default 0');
    expect(checkMigration).toContain('revoke all on private.vendor_identity_liveness from public, anon, authenticated;');
    expect(checkMigration).toContain('set mismatches = l.mismatches + 1');
  });

  it('only the service role can record or read the check state', () => {
    for (const name of [
      'record_vendor_identity_check(uuid, text)',
      'vendor_identity_state(uuid)',
      'vendor_identity_check_inputs(uuid)',
      'record_vendor_identity_liveness(uuid, text)',
    ]) {
      expect(checkMigration).toContain(`revoke all on function public.${name} from public, anon, authenticated;`);
      expect(checkMigration).toContain(`grant execute on function public.${name} to service_role;`);
    }
  });

  it('the first migration no longer holds the identity check recorder', () => {
    expect(migration).not.toContain('create or replace function public.record_vendor_identity_check');
  });
});
