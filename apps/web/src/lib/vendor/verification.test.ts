import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listLiveCatalogSeeds } from '@askalert/catalog';
import {
  DEFAULT_PRESENCE_RULES,
  VENDOR_DOCUMENT_KINDS,
  presenceChecksRequired,
} from '@askalert/db';
import { DOCUMENT_COPY } from './document-copy';
import { makeDocument, makeDraft } from './test-fixtures';
import { catalogServiceFacts } from './vendor-catalog';
import {
  describeMissingForDraft,
  hasGuarantorPhone,
  missingForDraft,
  presenceRequiredForDraft,
  selectedServicesForRules,
} from './verification';

// The first seed, plus services added to the catalog since.
const migration = ['20260361000001_vendor_verification_rules.sql', '20261211000039_viewing_services.sql', '20261211000055_barbing_service.sql']
  .map((file) => readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'supabase', 'migrations', file), 'utf8'))
  .join('\n');

describe('the SQL seed matches the catalog files', () => {
  it('has a row for every service, with the same facts', () => {
    let checked = 0;
    for (const seed of listLiveCatalogSeeds()) {
      for (const service of seed.services) {
        const facts = catalogServiceFacts(seed.category_slug, service.slug);
        expect(facts).not.toBeNull();
        const inspection = facts?.inspectionType ? `'${facts.inspectionType}'` : 'null';
        const docs = JSON.stringify(facts?.requiredDocuments ?? []).replace(/'/g, "''");
        const row = `('${seed.category_slug}', '${service.slug}', ${inspection}, ${facts?.regulated ? 'true' : 'false'}, '${docs}'::jsonb)`;
        expect(migration, `missing seed row for ${seed.category_slug}/${service.slug}`).toContain(row);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(40);
  });
});

describe('the seeded presence checks', () => {
  const services: Array<[string, string, boolean]> = [
    ['home-care', 'plumbing', true],
    ['home-care', 'electrical', true],
    ['home-care', 'ac-repair', true],
    ['home-care', 'refrigerator-freezer-repair', true],
    ['home-care', 'solar-inverter', true],
    ['home-care', 'generator-repair-servicing', true],
    ['carpentry', 'custom-furniture', true],
    ['carpentry', 'flooring', true],
    ['beauty-at-home', 'hair', true],
    ['beauty-at-home', 'makeup', true],
    ['security', 'guards', true],
    ['security', 'cctv-monitoring', true],
    ['security', 'armed-escort', true],
    ['tutors', 'home-lessons', true],
    ['tutors', 'online-lessons', false],
    ['tailoring', 'custom-tailoring', false],
    ['events', 'catering', false],
    ['events', 'photography', false],
    ['auto-services', 'car-ac', false],
    ['auto-services', 'engine-and-mechanical-repair', false],
    ['auto-services', 'car-rental-with-driver', false],
    ['auto-services', 'self-drive-car-rental', false],
  ];

  for (const [category, service, expected] of services) {
    it(`${category}/${service} is ${expected ? 'on' : 'off'}`, () => {
      expect(
        presenceChecksRequired(
          category,
          service,
          catalogServiceFacts(category, service),
          DEFAULT_PRESENCE_RULES,
        ),
      ).toBe(expected);
    });
  }
});

describe('regulated services in the catalog', () => {
  it('electrical needs its own trade evidence file', () => {
    expect(catalogServiceFacts('home-care', 'electrical')?.requiredDocuments).toEqual([
      { key: 'electrical-trade-evidence', label: 'Electrical trade evidence' },
    ]);
  });

  it('armed escort needs a licence and a police letter, as two files', () => {
    const keys = catalogServiceFacts('security', 'armed-escort')?.requiredDocuments.map((d) => d.key);
    expect(keys).toEqual(['valid-firearms-licence', 'police-approval-letter']);
  });

  it('an electrician with the basics but no trade evidence is told so', () => {
    const draft = makeDraft({
      categorySlugs: ['home-care'],
      serviceSlugsByCategory: { 'home-care': ['electrical'] },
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
      ],
    });
    expect(missingForDraft(draft, DEFAULT_PRESENCE_RULES)).toEqual([
      'licence:home-care/electrical:electrical-trade-evidence',
    ]);
    expect(describeMissingForDraft(missingForDraft(draft, DEFAULT_PRESENCE_RULES))).toBe(
      'Still needed: Electrical trade evidence for Electrical.',
    );
  });
});

describe('the camera live face and the identity check switch', () => {
  const basics = {
    address: '12 Admiralty Way, Lekki',
    documents: [
      makeDocument('government_id'),
      makeDocument('selfie_with_id'),
      makeDocument('passport_photo'),
    ],
  };
  const NO_PRESENCE = { categories: {}, services: {} };

  it('asks for the camera face when the identity check is off', () => {
    expect(missingForDraft(makeDraft(basics), NO_PRESENCE)).toEqual(['doc:live_face']);
    expect(missingForDraft(makeDraft(basics), { ...NO_PRESENCE, identityCheckOn: false })).toEqual([
      'doc:live_face',
    ]);
  });

  it('skips the camera face and asks for the face check when the identity check is on', () => {
    expect(missingForDraft(makeDraft(basics), { ...NO_PRESENCE, identityCheckOn: true })).toEqual([
      'face_check',
    ]);
  });

  it('lets the vendor submit once the face check is matched', () => {
    const draft = makeDraft({ ...basics, identityCheckStatus: 'matched' });
    expect(missingForDraft(draft, { ...NO_PRESENCE, identityCheckOn: true })).toEqual([]);
  });

  it('lets the vendor submit when the check is left for an admin', () => {
    for (const identityCheckStatus of ['manual', 'mismatch_final']) {
      const draft = makeDraft({ ...basics, identityCheckStatus });
      expect(missingForDraft(draft, { ...NO_PRESENCE, identityCheckOn: true })).toEqual([]);
    }
  });

  it('keeps the vendor from submitting after one mismatch, so they try again', () => {
    const draft = makeDraft({ ...basics, identityCheckStatus: 'mismatch' });
    expect(missingForDraft(draft, { ...NO_PRESENCE, identityCheckOn: true })).toEqual(['face_check']);
  });

  it('does not ask for the camera face again after a finished check, if the switch goes off', () => {
    const draft = makeDraft({ ...basics, identityCheckStatus: 'matched' });
    expect(missingForDraft(draft, { ...NO_PRESENCE, identityCheckOn: false })).toEqual([]);
  });

  it('still needs the other documents when the identity check is on', () => {
    const draft = makeDraft({
      ...basics,
      documents: [makeDocument('government_id')],
      identityCheckStatus: 'matched',
    });
    expect(missingForDraft(draft, { ...NO_PRESENCE, identityCheckOn: true })).toEqual([
      'doc:selfie_with_id',
      'doc:passport_photo',
    ]);
  });

  it('the SQL asks for the same things under the same rule', () => {
    const start = migration.indexOf('create or replace function public.vendor_requirements_met');
    const block = migration.slice(start, migration.indexOf('revoke all on function public.vendor_requirements_met'));
    expect(block).toContain('if not coalesce(v_identity_check_on, false)');
    expect(block).toContain('and not v_identity_check_done');
    expect(block).toContain("v_missing := v_missing || 'face_check'::text;");
  });
});

describe('draft helpers', () => {
  it('lists the picked services with their facts', () => {
    const picked = selectedServicesForRules({
      categorySlugs: ['home-care'],
      serviceSlugsByCategory: { 'home-care': ['plumbing'] },
    });
    expect(picked).toHaveLength(1);
    expect(picked[0]?.facts?.inspectionType).toBe('home_visit');
  });

  it('knows when presence checks apply', () => {
    expect(
      presenceRequiredForDraft(
        { categorySlugs: ['tutors'], serviceSlugsByCategory: { tutors: ['home-lessons'] } },
        DEFAULT_PRESENCE_RULES,
      ),
    ).toBe(true);
    expect(
      presenceRequiredForDraft(
        { categorySlugs: ['tutors'], serviceSlugsByCategory: { tutors: ['online-lessons'] } },
        DEFAULT_PRESENCE_RULES,
      ),
    ).toBe(false);
  });

  it('accepts a typed or a saved guarantor number', () => {
    expect(hasGuarantorPhone({ guarantorPhone: '', guarantorPhoneLast4: '' })).toBe(false);
    expect(hasGuarantorPhone({ guarantorPhone: '08031234567', guarantorPhoneLast4: '' })).toBe(true);
    expect(hasGuarantorPhone({ guarantorPhone: '', guarantorPhoneLast4: '4567' })).toBe(true);
    expect(hasGuarantorPhone({ guarantorPhone: '123', guarantorPhoneLast4: '' })).toBe(false);
  });
});

describe('requirement copy', () => {
  it('explains every kind of document in plain English', () => {
    for (const kind of VENDOR_DOCUMENT_KINDS) {
      const copy = DOCUMENT_COPY[kind];
      expect(copy.title.length).toBeGreaterThan(3);
      expect(copy.detail.length).toBeGreaterThan(10);
      expect(copy.example.length).toBeGreaterThan(10);
      expect(copy.why.length).toBeGreaterThan(10);
    }
  });

  it('tells buyers the live face is seen before a visit', () => {
    expect(DOCUMENT_COPY.live_face.why).toMatch(/Buyers see this face before a visit/);
  });
});
