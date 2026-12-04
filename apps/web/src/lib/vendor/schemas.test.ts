import { describe, expect, it } from 'vitest';
import { DEFAULT_PRESENCE_RULES, EMPTY_PRESENCE_RULES } from '@askalert/db';
import { makeDocument, makeDraft } from './test-fixtures';
import { createServiceRateCardFromSeed, findCatalogService } from './vendor-catalog';
import {
  areasStepSchema,
  areasStepSchemaWithLimit,
  categoriesStepSchema,
  computeOnboardingCompleteness,
  effectiveIdentityNumber,
  listServiceRateCardIssues,
  payoutStepSchema,
  rateCardSchema,
  validateCoverageRows,
  validateDocumentsStep,
  validateServiceRateCard,
  validateTypesStep,
  whoYouAreSchema,
} from './schemas';

describe('vendor onboarding validation', () => {
  it('requires business name and address for business entity', () => {
    const result = whoYouAreSchema.safeParse({
      entityType: 'business',
      displayName: 'Ada',
      legalName: 'Ada Okoro',
      dateOfBirth: '1990-05-12',
      address: '',
      businessName: '',
      businessAddress: '',
      ninOrBvn: '12345678901',
    });
    expect(result.success).toBe(false);
  });

  it('asks the owner of a registered business for a home address too', () => {
    const base = {
      entityType: 'business' as const,
      displayName: 'Ada Cleaning',
      legalName: 'Ada Okoro',
      dateOfBirth: '1990-05-12',
      businessName: 'Ada Cleaning Ltd',
      businessAddress: '5 Admiralty Way, Lekki',
      rcOrBnNumber: 'RC1234567',
      ninOrBvn: '12345678901',
    };
    expect(whoYouAreSchema.safeParse({ ...base, address: '' }).success).toBe(false);
    expect(whoYouAreSchema.safeParse({ ...base, address: '12 Lekki Gardens' }).success).toBe(true);
  });

  it('treats a saved last 4 as a filled-in identity number', () => {
    expect(effectiveIdentityNumber({ ninOrBvn: '', idLast4: '' })).toBe('');
    expect(effectiveIdentityNumber({ ninOrBvn: '', idLast4: '4821' })).toHaveLength(11);
    expect(effectiveIdentityNumber({ ninOrBvn: '12345678901', idLast4: '8901' })).toBe(
      '12345678901',
    );
  });

  it('accepts individual with legal identity fields', () => {
    const result = whoYouAreSchema.safeParse({
      entityType: 'individual',
      displayName: 'Ada Okoro',
      legalName: 'Ada Okoro',
      dateOfBirth: '1990-05-12',
      address: '12 Admiralty Way, Lekki Phase 1',
      businessName: '',
      businessAddress: '',
      ninOrBvn: '12345678901',
    });
    expect(result.success).toBe(true);
  });

  it('rejects under-18 and short NIN or BVN', () => {
    expect(
      whoYouAreSchema.safeParse({
        entityType: 'individual',
        displayName: 'Ada',
        legalName: 'Ada Okoro',
        dateOfBirth: '2015-01-01',
        address: 'Lekki',
        businessName: '',
        businessAddress: '',
        ninOrBvn: '12345678901',
      }).success,
    ).toBe(false);
    expect(
      whoYouAreSchema.safeParse({
        entityType: 'individual',
        displayName: 'Ada',
        legalName: 'Ada Okoro',
        dateOfBirth: '1990-05-12',
        address: 'Lekki',
        businessName: '',
        businessAddress: '',
        ninOrBvn: '12345',
      }).success,
    ).toBe(false);
  });

  it('requires at least one category and area', () => {
    expect(categoriesStepSchema.safeParse({ categorySlugs: [] }).success).toBe(false);
    expect(areasStepSchema.safeParse({ areaSlugs: ['lekki'] }).success).toBe(true);
  });

  it('enforces plan max on service areas', () => {
    const limited = areasStepSchemaWithLimit(2);
    expect(
      limited.safeParse({ areaSlugs: ['lekki', 'ikorodu', 'ikeja'] }).success,
    ).toBe(false);
    expect(limited.safeParse({ areaSlugs: ['lekki', 'ikorodu'] }).success).toBe(true);
  });

  it('blocks mixing All of Lagos with specific Lagos places', () => {
    expect(
      validateCoverageRows(
        [
          { stateSlug: 'lagos', locationSlug: 'lekki' },
          { stateSlug: 'lagos', locationSlug: 'lekki' },
        ],
        2,
      ),
    ).toMatch(/already added/i);
    expect(
      validateCoverageRows(
        [
          { stateSlug: 'lagos', locationSlug: 'lagos-all' },
          { stateSlug: 'lagos', locationSlug: 'lekki' },
        ],
        2,
      ),
    ).toMatch(/already covers/i);
    expect(
      validateCoverageRows([{ stateSlug: 'lagos', locationSlug: 'lekki' }], 2),
    ).toBeNull();
  });

  it('validates rate card bounds', () => {
    const bad = rateCardSchema.safeParse({
      categorySlug: 'shortlets',
      startingPriceMinor: 50_000_00,
      minPriceMinor: 80_000_00,
      maxPriceMinor: 40_000_00,
      unit: 'night',
      notes: '',
    });
    expect(bad.success).toBe(false);

    const good = rateCardSchema.safeParse({
      categorySlug: 'shortlets',
      startingPriceMinor: 50_000_00,
      minPriceMinor: 40_000_00,
      maxPriceMinor: 90_000_00,
      unit: 'night',
      notes: '',
    });
    expect(good.success).toBe(true);
  });

  it('requires at least one type per category', () => {
    expect(
      validateTypesStep(['events'], { events: [] }),
    ).toMatch(/at least one type/i);
    expect(validateTypesStep(['events'], { events: ['wedding'] })).toBeNull();
  });

  it('validates catalog-backed service rate cards', () => {
    const catalog = findCatalogService('events', 'catering');
    expect(catalog).toBeDefined();
    const card = createServiceRateCardFromSeed('events', catalog!);
    expect(validateServiceRateCard(card)).toBeNull();
  });

  it('lists per-service rate card issues with names', () => {
    const issues = listServiceRateCardIssues(
      makeDraft({
        displayName: 'Ada',
        legalName: 'Ada Okoro',
        dateOfBirth: '1990-05-12',
        address: 'Lekki',
        ninOrBvn: '12345678901',
        categorySlugs: ['events'],
        typeSlugsByCategory: { events: ['wedding'] },
        serviceSlugsByCategory: { events: ['catering', 'dj'] },
        currentStep: 'rate_cards',
      }),
    );
    expect(issues.length).toBe(2);
    expect(issues[0]?.serviceName.length).toBeGreaterThan(0);
    expect(issues[0]?.error).toMatch(/pricing not saved/i);
  });

  it('requires a 10-digit account number', () => {
    expect(
      payoutStepSchema.safeParse({
        bankName: 'GTBank',
        accountName: 'Ada Okoro',
        accountNumber: '12345',
      }).success,
    ).toBe(false);
    expect(
      payoutStepSchema.safeParse({
        bankName: 'GTBank',
        accountName: 'Ada Okoro',
        accountNumber: '0123456789',
      }).success,
    ).toBe(true);
  });

  it('treats payout as optional in review completeness', () => {
    const completeness = computeOnboardingCompleteness(
      makeDraft({
        displayName: 'Ada',
        legalName: 'Ada Okoro',
        dateOfBirth: '1990-05-12',
        address: 'Lekki',
        ninOrBvn: '12345678901',
        weeklyHours: [],
        currentStep: 'review',
      }),
      DEFAULT_PRESENCE_RULES,
    );
    expect(completeness.items.find((item) => item.id === 'payout')?.optional).toBe(true);
    expect(completeness.percent).toBeLessThan(100);
  });

  it('asks a plumber for the full set, not just an ID and a selfie', () => {
    const draft = makeDraft({
      categorySlugs: ['home-care'],
      serviceSlugsByCategory: { 'home-care': ['plumbing'] },
      address: '12 Admiralty Way, Lekki',
      documents: [makeDocument('government_id'), makeDocument('selfie_with_id')],
    });
    const message = validateDocumentsStep(draft, DEFAULT_PRESENCE_RULES);
    expect(message).toMatch(/passport photo/i);
    expect(message).toMatch(/live face/i);
    expect(message).toMatch(/guarantor/i);
    expect(message).toMatch(/proof of your home address/i);
    expect(message).toMatch(/past work/i);
  });

  it('is done for an online tutor with the four base documents', () => {
    const draft = makeDraft({
      categorySlugs: ['tutors'],
      serviceSlugsByCategory: { tutors: ['online-lessons'] },
      address: '12 Admiralty Way, Lekki',
      documents: [
        makeDocument('government_id'),
        makeDocument('selfie_with_id'),
        makeDocument('passport_photo'),
        makeDocument('live_face', { capturePurpose: 'onboarding' }),
      ],
    });
    expect(validateDocumentsStep(draft, DEFAULT_PRESENCE_RULES)).toBeNull();
  });

  it('asks a home-lessons tutor for a guarantor', () => {
    const draft = makeDraft({
      categorySlugs: ['tutors'],
      serviceSlugsByCategory: { tutors: ['home-lessons'] },
      address: '12 Admiralty Way, Lekki',
      documents: [
        makeDocument('government_id'),
        makeDocument('selfie_with_id'),
        makeDocument('passport_photo'),
        makeDocument('live_face', { capturePurpose: 'onboarding' }),
      ],
    });
    expect(validateDocumentsStep(draft, DEFAULT_PRESENCE_RULES)).toMatch(/guarantor/i);
    expect(validateDocumentsStep(draft, EMPTY_PRESENCE_RULES)).toBeNull();
  });

  it('a saved guarantor number counts, a typed one counts, nothing does not', () => {
    const base = makeDraft({
      categorySlugs: ['tutors'],
      serviceSlugsByCategory: { tutors: ['home-lessons'] },
      address: '12 Admiralty Way, Lekki',
      guarantorName: 'Ada Obi',
      guarantorRelationship: 'Sister',
      documents: [
        makeDocument('government_id'),
        makeDocument('selfie_with_id'),
        makeDocument('passport_photo'),
        makeDocument('live_face', { capturePurpose: 'onboarding' }),
        makeDocument('guarantor_id'),
        makeDocument('proof_of_address'),
        makeDocument('work_sample'),
      ],
    });
    expect(validateDocumentsStep(base, DEFAULT_PRESENCE_RULES)).toMatch(/phone number/i);
    expect(
      validateDocumentsStep({ ...base, guarantorPhone: '0803 123 4567' }, DEFAULT_PRESENCE_RULES),
    ).toBeNull();
    expect(
      validateDocumentsStep({ ...base, guarantorPhoneLast4: '4567' }, DEFAULT_PRESENCE_RULES),
    ).toBeNull();
  });

  it('asks a registered business for the RC or BN number and two documents', () => {
    const draft = makeDraft({
      entityType: 'business',
      address: '12 Admiralty Way, Lekki',
      documents: [
        makeDocument('government_id'),
        makeDocument('selfie_with_id'),
        makeDocument('passport_photo'),
        makeDocument('live_face', { capturePurpose: 'onboarding' }),
      ],
    });
    const message = validateDocumentsStep(draft, DEFAULT_PRESENCE_RULES);
    expect(message).toMatch(/RC or BN number/i);
    expect(message).toMatch(/business registration/i);
    expect(message).toMatch(/proof of your business address/i);
    expect(
      validateDocumentsStep(
        {
          ...draft,
          rcOrBnNumber: 'RC1234567',
          documents: [
            ...draft.documents,
            makeDocument('business_registration'),
            makeDocument('business_address_proof'),
          ],
        },
        DEFAULT_PRESENCE_RULES,
      ),
    ).toBeNull();
  });

  it('asks for one licence file per required document of a regulated service', () => {
    const draft = makeDraft({
      categorySlugs: ['security'],
      serviceSlugsByCategory: { security: ['armed-escort'] },
      address: '12 Admiralty Way, Lekki',
      guarantorName: 'Ada Obi',
      guarantorRelationship: 'Sister',
      guarantorPhoneLast4: '4567',
      documents: [
        makeDocument('government_id'),
        makeDocument('selfie_with_id'),
        makeDocument('passport_photo'),
        makeDocument('live_face', { capturePurpose: 'onboarding' }),
        makeDocument('guarantor_id'),
        makeDocument('proof_of_address'),
        makeDocument('work_sample'),
        makeDocument('licence', {
          serviceRef: 'security/armed-escort',
          requirementKey: 'valid-firearms-licence',
        }),
      ],
    });
    const message = validateDocumentsStep(draft, DEFAULT_PRESENCE_RULES);
    expect(message).toMatch(/Police approval letter for Armed escort/i);
    expect(message).not.toMatch(/Valid firearms licence/i);
  });

  it('a home-visit service with presence checks switched off drops the extra items', () => {
    const draft = makeDraft({
      categorySlugs: ['home-care'],
      serviceSlugsByCategory: { 'home-care': ['plumbing'] },
      address: '12 Admiralty Way, Lekki',
      documents: [
        makeDocument('government_id'),
        makeDocument('selfie_with_id'),
        makeDocument('passport_photo'),
        makeDocument('live_face', { capturePurpose: 'onboarding' }),
      ],
    });
    expect(validateDocumentsStep(draft, EMPTY_PRESENCE_RULES)).toMatch(/guarantor/i);
    expect(
      validateDocumentsStep(draft, { categories: {}, services: { 'home-care/plumbing': false } }),
    ).toBeNull();
  });

  it('does not count rejected or expired files', () => {
    const complete = [
      makeDocument('selfie_with_id'),
      makeDocument('passport_photo'),
      makeDocument('live_face', { capturePurpose: 'onboarding' }),
    ];
    const draftWith = (id: ReturnType<typeof makeDocument>) =>
      makeDraft({ address: '12 Admiralty Way, Lekki', documents: [id, ...complete] });
    expect(
      validateDocumentsStep(
        draftWith(makeDocument('government_id', { status: 'rejected' })),
        DEFAULT_PRESENCE_RULES,
      ),
    ).toMatch(/rejected/i);
    expect(
      validateDocumentsStep(
        draftWith(makeDocument('government_id', { status: 'expired' })),
        DEFAULT_PRESENCE_RULES,
      ),
    ).toMatch(/expired/i);
    expect(
      validateDocumentsStep(
        draftWith(makeDocument('government_id', { status: 'clean', scanned: true })),
        DEFAULT_PRESENCE_RULES,
      ),
    ).toBeNull();
  });

  it('a business needs an RC or BN number in the identity step', () => {
    const base = {
      entityType: 'business' as const,
      displayName: 'Ada Cleaning',
      legalName: 'Ada Okoro',
      dateOfBirth: '1990-05-12',
      address: '12 Lekki Gardens',
      businessName: 'Ada Cleaning Ltd',
      businessAddress: '5 Admiralty Way, Lekki',
      ninOrBvn: '12345678901',
    };
    expect(whoYouAreSchema.safeParse({ ...base, rcOrBnNumber: '' }).success).toBe(false);
    expect(whoYouAreSchema.safeParse({ ...base, rcOrBnNumber: 'RC1234567' }).success).toBe(true);
    expect(
      whoYouAreSchema.safeParse({
        ...base,
        rcOrBnNumber: 'RC1234567',
        businessDescription: 'Reliable home plumbing across Lekki.',
      }).success,
    ).toBe(true);
    expect(
      whoYouAreSchema.safeParse({
        ...base,
        rcOrBnNumber: 'RC1234567',
        businessDescription: 'a'.repeat(501),
      }).success,
    ).toBe(false);
  });
});
