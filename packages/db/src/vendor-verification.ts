/**
 * Vendor verification rules. The same rules live in SQL
 * (supabase/migrations/20260361000001_vendor_verification_rules.sql, vendor_requirements_met).
 * This file is what the unit tests check, and what the wizard uses to show requirements.
 * The server has the last word. The wizard only helps people get it right the first time.
 */

export type VendorEntityKind = 'individual' | 'business';

/** The kinds of inspection a service can need. */
export const PRESENCE_DEFAULT_INSPECTION_TYPES = ['home_visit', 'site_measure'] as const;

export type ServiceDocumentRequirement = { key: string; label: string };

/** Facts about one service. The server keeps them in catalog_service_rules. */
export type ServiceRuleFacts = {
  inspectionType: string | null;
  regulated: boolean;
  requiredDocuments: readonly ServiceDocumentRequirement[];
};

/** Admin switches. true = on, false = off, missing or null = use the default. */
export type PresenceRules = {
  categories: Readonly<Record<string, boolean | null>>;
  /** Keyed by "category/service". */
  services: Readonly<Record<string, boolean | null>>;
  /**
   * The identity check switch (Settings, super admin). Off when missing.
   * It rides along with the rules because the wizard reads both from the server together.
   */
  identityCheckOn?: boolean;
};

/**
 * True when the face check is finished for this vendor, so nothing more is asked of them:
 * - matched: the face matched the ID.
 * - manual: the provider could not decide, so an admin decides by hand.
 * - mismatch_final: the face did not match twice, so an admin decides by hand.
 * A first mismatch is not finished, because the vendor can try once more.
 * Mirrors vendor_requirements_met().
 */
export function identityCheckDone(identityCheckStatus: string): boolean {
  return (
    identityCheckStatus === 'matched' ||
    identityCheckStatus === 'manual' ||
    identityCheckStatus === 'mismatch_final'
  );
}

/**
 * With the identity check on, the face check must be finished before the vendor can submit.
 * With it off, nothing is sent to the provider and this is never asked for.
 * Mirrors vendor_requirements_met().
 */
export function faceCheckRequired(
  identityCheckOn: boolean,
  identityCheckStatus: string = 'self_declared',
): boolean {
  return identityCheckOn && !identityCheckDone(identityCheckStatus);
}

/**
 * The camera live face at sign-up is only asked for when the identity check is off.
 * With the check on, the Bytid face check replaces it. A vendor who already finished the check
 * is not asked for the camera photo if the switch is turned off later, so turning it off
 * never strands someone who already did the work.
 * Mirrors vendor_requirements_met().
 */
export function onboardingLiveFaceRequired(
  identityCheckOn: boolean,
  identityCheckStatus: string = 'self_declared',
): boolean {
  return !identityCheckOn && !identityCheckDone(identityCheckStatus);
}

export function serviceRef(categorySlug: string, serviceSlug: string): string {
  return `${categorySlug}/${serviceSlug}`;
}

/** Same result as the SQL seed: lower case, runs of other characters become one dash. */
export function documentRequirementKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Service setting wins over category. If neither is set, on for home visits and site measures.
 * Mirrors presence_checks_required().
 */
export function presenceChecksRequired(
  categorySlug: string,
  serviceSlug: string,
  facts: ServiceRuleFacts | null,
  rules: PresenceRules,
): boolean {
  const service = rules.services[serviceRef(categorySlug, serviceSlug)];
  if (service !== null && service !== undefined) {
    return service;
  }
  const category = rules.categories[categorySlug];
  if (category !== null && category !== undefined) {
    return category;
  }
  return (
    facts?.inspectionType !== null &&
    facts?.inspectionType !== undefined &&
    (PRESENCE_DEFAULT_INSPECTION_TYPES as readonly string[]).includes(facts.inspectionType)
  );
}

export type PresenceSource = 'service' | 'category' | 'default';

/** Where the answer from presenceChecksRequired() came from. The admin screen shows it. */
export function presenceChecksSource(
  categorySlug: string,
  serviceSlug: string,
  rules: PresenceRules,
): PresenceSource {
  const service = rules.services[serviceRef(categorySlug, serviceSlug)];
  if (service !== null && service !== undefined) {
    return 'service';
  }
  const category = rules.categories[categorySlug];
  if (category !== null && category !== undefined) {
    return 'category';
  }
  return 'default';
}

export type PresenceRuleRow = {
  category_slug: string;
  service_slug?: string | null;
  presence_checks: boolean | null;
};

/** Turn the two rule tables into one lookup. */
export function presenceRulesFromRows(
  categoryRows: readonly PresenceRuleRow[],
  serviceRows: readonly PresenceRuleRow[],
): PresenceRules {
  const categories: Record<string, boolean | null> = {};
  for (const row of categoryRows) {
    categories[row.category_slug] = row.presence_checks;
  }
  const services: Record<string, boolean | null> = {};
  for (const row of serviceRows) {
    if (row.service_slug) {
      services[serviceRef(row.category_slug, row.service_slug)] = row.presence_checks;
    }
  }
  return { categories, services };
}

/** Facts about a catalog seed service, in the shape the rules use. */
export function serviceRuleFactsFromSeed(service: {
  inspection_type?: string | null;
  regulated?: boolean;
  required_documents?: readonly string[];
}): ServiceRuleFacts {
  return {
    inspectionType: service.inspection_type ?? null,
    regulated: service.regulated ?? false,
    requiredDocuments: (service.required_documents ?? []).map((label) => ({
      key: documentRequirementKey(label),
      label,
    })),
  };
}

export type VerificationDocument = {
  kind: string;
  status: string;
  expiresAt: string | null;
  serviceRef?: string | null;
  requirementKey?: string | null;
  capturePurpose?: string | null;
};

const USABLE_STATUSES = ['uploaded', 'scanning', 'scan_not_configured', 'clean'] as const;

/** A file counts when it is stored, not rejected, and not past its expiry date. */
export function isUsableVerificationDocument(doc: VerificationDocument, now: Date): boolean {
  if (!(USABLE_STATUSES as readonly string[]).includes(doc.status)) {
    return false;
  }
  return doc.expiresAt === null || new Date(doc.expiresAt).getTime() > now.getTime();
}

export type VerificationSelectedService = {
  categorySlug: string;
  serviceSlug: string;
  facts: ServiceRuleFacts | null;
};

export type VerificationInput = {
  entityType: VendorEntityKind;
  homeAddress: string;
  rcOrBnNumber: string;
  guarantor: { name: string; relationship: string; hasPhone: boolean };
  services: readonly VerificationSelectedService[];
  documents: readonly VerificationDocument[];
  rules: PresenceRules;
  now: Date;
  /**
   * The identity check switch and the vendor's saved result. Leave out to mean the check is
   * off and nothing is saved, which keeps the camera step required.
   */
  identityCheck?: { on: boolean; status?: string };
};

/**
 * Everything still missing, as short codes. Mirrors vendor_requirements_met().
 * Codes: home_address, rc_or_bn_number, guarantor_name, guarantor_relationship,
 * guarantor_phone, face_check, doc:<kind>, licence:<category>/<service>:<document key>.
 */
export function missingVerificationItems(input: VerificationInput): string[] {
  const missing: string[] = [];
  const usable = input.documents.filter((doc) => isUsableVerificationDocument(doc, input.now));
  const hasKind = (kind: string) => usable.some((doc) => doc.kind === kind);

  if (input.homeAddress.trim().length === 0) {
    missing.push('home_address');
  }

  for (const kind of ['government_id', 'selfie_with_id', 'passport_photo']) {
    if (!hasKind(kind)) {
      missing.push(`doc:${kind}`);
    }
  }
  if (
    onboardingLiveFaceRequired(input.identityCheck?.on ?? false, input.identityCheck?.status) &&
    !usable.some(
      (doc) => doc.kind === 'live_face' && (doc.capturePurpose ?? 'onboarding') === 'onboarding',
    )
  ) {
    missing.push('doc:live_face');
  }

  if (faceCheckRequired(input.identityCheck?.on ?? false, input.identityCheck?.status)) {
    missing.push('face_check');
  }

  if (input.entityType === 'business') {
    if (input.rcOrBnNumber.trim().length === 0) {
      missing.push('rc_or_bn_number');
    }
    for (const kind of ['business_registration', 'business_address_proof']) {
      if (!hasKind(kind)) {
        missing.push(`doc:${kind}`);
      }
    }
  }

  let needsPresence = false;
  for (const service of input.services) {
    if (presenceChecksRequired(service.categorySlug, service.serviceSlug, service.facts, input.rules)) {
      needsPresence = true;
    }
    if (service.facts?.regulated) {
      const ref = serviceRef(service.categorySlug, service.serviceSlug);
      for (const required of service.facts.requiredDocuments) {
        const found = usable.some(
          (doc) =>
            doc.kind === 'licence' && doc.serviceRef === ref && doc.requirementKey === required.key,
        );
        if (!found) {
          missing.push(`licence:${ref}:${required.key}`);
        }
      }
    }
  }

  if (needsPresence) {
    if (input.guarantor.name.trim().length < 2) {
      missing.push('guarantor_name');
    }
    if (input.guarantor.relationship.trim().length < 2) {
      missing.push('guarantor_relationship');
    }
    if (!input.guarantor.hasPhone) {
      missing.push('guarantor_phone');
    }
    for (const kind of ['guarantor_id', 'proof_of_address', 'work_sample']) {
      if (!hasKind(kind)) {
        missing.push(`doc:${kind}`);
      }
    }
  }

  return missing;
}

/** True when any picked service needs presence checks. The wizard uses this to show the extra steps. */
export function anyPresenceRequired(
  services: readonly VerificationSelectedService[],
  rules: PresenceRules,
): boolean {
  return services.some((service) =>
    presenceChecksRequired(service.categorySlug, service.serviceSlug, service.facts, rules),
  );
}

/** No switches set. Every service uses its default. */
export const EMPTY_PRESENCE_RULES: PresenceRules = { categories: {}, services: {} };

/** Seeded switches. The same values the migration writes. Used when the server cannot be read. */
export const DEFAULT_PRESENCE_RULES: PresenceRules = {
  categories: { 'beauty-at-home': true, security: true },
  services: { 'tutors/home-lessons': true },
};

/** Phone numbers are stored as E.164. A Nigerian number like 0803 123 4567 becomes +2348031234567. */
export function normalizePhoneE164(input: string): string | null {
  const cleaned = input.replace(/[\s\-().]/g, '');
  let candidate: string;
  if (cleaned.startsWith('+')) {
    candidate = cleaned;
  } else if (cleaned.startsWith('234')) {
    candidate = `+${cleaned}`;
  } else if (cleaned.startsWith('0') && cleaned.length === 11) {
    candidate = `+234${cleaned.slice(1)}`;
  } else {
    return null;
  }
  return /^\+[1-9][0-9]{7,14}$/.test(candidate) ? candidate : null;
}

export const FACE_CHECK_MODES = ['manual', 'auto'] as const;
export type FaceCheckMode = (typeof FACE_CHECK_MODES)[number];

/** Only manual review is built. The server refuses to save auto. Mirrors set_verification_setting(). */
export function canSaveFaceCheckMode(mode: FaceCheckMode): boolean {
  return mode === 'manual';
}

export const IDENTITY_CHECK_STATUSES = [
  'self_declared',
  'matched',
  'mismatch',
  'mismatch_final',
  'manual',
] as const;
export type IdentityCheckStatus = (typeof IDENTITY_CHECK_STATUSES)[number];

/** Who may change presence checks. Mirrors set_presence_checks(). */
export function canChangePresenceChecks(role: string): boolean {
  return role === 'admin_super' || role === 'admin_operations';
}

/** Who may see the full guarantor number, and only through the audited function. */
export function canRevealGuarantorPhone(role: string): boolean {
  return role === 'admin_super' || role === 'admin_operations' || role === 'admin_support';
}

/** Super admin only. Mirrors set_verification_setting(). */
export function canChangeVerificationSettings(role: string): boolean {
  return role === 'admin_super';
}

type MissingLabelContext = {
  /** Service names by "category/service", for licence lines. */
  serviceName?: (ref: string) => string | undefined;
  /** Document labels by "category/service:key". */
  documentLabel?: (ref: string, key: string) => string | undefined;
};

const MISSING_TEXT: Readonly<Record<string, string>> = {
  home_address: 'your home address',
  rc_or_bn_number: 'your RC or BN number',
  guarantor_name: 'the name of your guarantor',
  guarantor_relationship: 'how your guarantor knows you',
  guarantor_phone: 'your guarantor’s phone number',
  'doc:government_id': 'a photo of your government ID',
  'doc:selfie_with_id': 'a selfie holding your ID',
  'doc:passport_photo': 'a passport photo',
  'doc:live_face': 'a live face check with your camera',
  face_check: 'your face check',
  'doc:business_registration': 'your business registration (CAC, RC or BN)',
  'doc:business_address_proof': 'proof of your business address',
  'doc:guarantor_id': 'your guarantor’s ID',
  'doc:proof_of_address': 'proof of your home address',
  'doc:work_sample': 'a photo of your past work',
};

/** One plain-English phrase per missing code. Unknown codes are skipped. */
export function describeMissingItems(
  codes: readonly string[],
  context: MissingLabelContext = {},
): string[] {
  const lines: string[] = [];
  for (const code of codes) {
    const known = MISSING_TEXT[code];
    if (known) {
      lines.push(known);
      continue;
    }
    const licence = /^licence:([a-z0-9-]+\/[a-z0-9-]+):([a-z0-9-]+)$/.exec(code);
    if (licence?.[1] && licence[2]) {
      const label = context.documentLabel?.(licence[1], licence[2]) ?? 'the required licence';
      const service = context.serviceName?.(licence[1]);
      lines.push(service ? `${label} for ${service}` : label);
    }
  }
  return lines;
}
