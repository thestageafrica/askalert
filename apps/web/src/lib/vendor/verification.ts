import {
  anyPresenceRequired,
  describeMissingItems,
  missingVerificationItems,
  normalizePhoneE164,
  type PresenceRules,
  type VerificationDocument,
  type VerificationSelectedService,
} from '@askalert/db';
import type { VendorDocument, VendorProfileDraft } from './types';
import { catalogServiceFacts, findCatalogService } from './vendor-catalog';

type DraftServices = Pick<VendorProfileDraft, 'categorySlugs' | 'serviceSlugsByCategory'>;

/** The services this vendor picked, with the facts the rules need. */
export function selectedServicesForRules(draft: DraftServices): VerificationSelectedService[] {
  const rows: VerificationSelectedService[] = [];
  for (const categorySlug of draft.categorySlugs) {
    for (const serviceSlug of draft.serviceSlugsByCategory[categorySlug] ?? []) {
      rows.push({ categorySlug, serviceSlug, facts: catalogServiceFacts(categorySlug, serviceSlug) });
    }
  }
  return rows;
}

function toVerificationDocument(doc: VendorDocument): VerificationDocument {
  return {
    kind: doc.kind,
    status: doc.status,
    expiresAt: doc.expiresAt,
    serviceRef: doc.serviceRef ?? null,
    requirementKey: doc.requirementKey ?? null,
    capturePurpose: doc.capturePurpose ?? null,
  };
}

/** A typed number that works, or a number already saved on the server (last 4 digits came back). */
export function hasGuarantorPhone(
  draft: Pick<VendorProfileDraft, 'guarantorPhone' | 'guarantorPhoneLast4'>,
): boolean {
  return (
    normalizePhoneE164(draft.guarantorPhone) !== null || /^\d{4}$/.test(draft.guarantorPhoneLast4)
  );
}

/** Everything still missing for this draft. The same list the server builds at submit. */
export function missingForDraft(
  draft: VendorProfileDraft,
  rules: PresenceRules,
  now: Date = new Date(),
): string[] {
  return missingVerificationItems({
    entityType: draft.entityType,
    homeAddress: draft.address,
    rcOrBnNumber: draft.rcOrBnNumber,
    guarantor: {
      name: draft.guarantorName,
      relationship: draft.guarantorRelationship,
      hasPhone: hasGuarantorPhone(draft),
    },
    services: selectedServicesForRules(draft),
    documents: draft.documents.map(toVerificationDocument),
    rules,
    now,
    // With the identity check on, the face check must be finished before submit and the camera
    // photo is skipped. The server applies the same rule when the vendor submits.
    identityCheck: { on: rules.identityCheckOn === true, status: draft.identityCheckStatus },
  });
}

export function presenceRequiredForDraft(draft: DraftServices, rules: PresenceRules): boolean {
  return anyPresenceRequired(selectedServicesForRules(draft), rules);
}

/** Names for the licence lines: "Valid firearms licence for Armed escort". */
export const MISSING_LABEL_CONTEXT = {
  serviceName: (ref: string): string | undefined => {
    const [categorySlug, serviceSlug] = ref.split('/');
    return categorySlug && serviceSlug
      ? (findCatalogService(categorySlug, serviceSlug)?.name ?? undefined)
      : undefined;
  },
  documentLabel: (ref: string, key: string): string | undefined => {
    const [categorySlug, serviceSlug] = ref.split('/');
    if (!categorySlug || !serviceSlug) {
      return undefined;
    }
    return catalogServiceFacts(categorySlug, serviceSlug)?.requiredDocuments.find(
      (item) => item.key === key,
    )?.label;
  },
};

/** One plain sentence for what is missing, or null when nothing is. */
export function describeMissingForDraft(codes: readonly string[]): string | null {
  const lines = describeMissingItems(codes, MISSING_LABEL_CONTEXT);
  if (lines.length === 0) {
    return null;
  }
  return `Still needed: ${lines.join(', ')}.`;
}
