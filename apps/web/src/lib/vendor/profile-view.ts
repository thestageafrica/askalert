/** What the vendor's own profile page says: how complete it is, and where each check stands. Only from what is saved. */
import { anyPresenceRequired, serviceRef, type PresenceRules } from '@askalert/db';
import { missingForDraft, selectedServicesForRules, hasGuarantorPhone } from './verification';
import type { VendorDocument, VendorDocumentKind, VendorProfileDraft, VendorStatus } from './types';

/** Buyers see the business name when there is one. The vendor card on the server uses the same rule. */
export const shownName = (draft: Pick<VendorProfileDraft, 'businessName' | 'displayName'>): string => draft.businessName.trim() || draft.displayName.trim();

/** Approved and waiting profiles cannot change a file: the server refuses it. */
export const filesOpen = (status: VendorStatus): boolean => status === 'draft' || status === 'needs_info' || status === 'rejected';

export type ProfileStep = { id: 'about' | 'services' | 'areas' | 'prices' | 'photos' | 'documents'; label: string; done: boolean };

/** `workPhotos` is how many buyers can see; null while it is not known or before approval, when none can be added. */
export function profileSteps(draft: VendorProfileDraft, rules: PresenceRules, workPhotos: number | null): { percent: number; steps: ProfileStep[]; next: ProfileStep | null } {
  const missing = missingForDraft(draft, rules);
  const steps: ProfileStep[] = [
    { id: 'about', label: 'Write about your work', done: draft.businessDescription.trim().length > 0 },
    { id: 'services', label: 'Choose your services', done: draft.categorySlugs.length > 0 },
    { id: 'areas', label: 'Add your service areas', done: draft.areaSlugs.length > 0 },
    { id: 'prices', label: 'Set your prices', done: draft.serviceRateCards.length > 0 },
    ...(workPhotos === null ? [] : [{ id: 'photos' as const, label: 'Add work photos', done: workPhotos > 0 }]),
    { id: 'documents', label: 'Add your documents', done: draft.status === 'approved' || !missing.some((code) => /^(doc|licence):/.test(code)) },
  ];
  const done = steps.filter((s) => s.done).length;
  return { percent: Math.round((done * 100) / steps.length), steps, next: steps.find((s) => !s.done) ?? null };
}

export type Check = { label: string; state: string; tone: 'good' | 'warning' | 'neutral' };

/** Where a set of files stands. `granted` is the level staff gave after looking at them. */
function filesState(docs: readonly VendorDocument[], kinds: readonly VendorDocumentKind[], status: VendorStatus, granted: boolean): Omit<Check, 'label'> {
  const mine = docs.filter((d) => kinds.includes(d.kind));
  const good = (kind: VendorDocumentKind) => mine.some((d) => d.kind === kind && d.status !== 'rejected' && d.status !== 'expired');
  if (granted) return { state: 'Approved', tone: 'good' };
  if (mine.length === 0) return { state: 'Not added', tone: 'neutral' };
  if (!kinds.every(good)) return mine.some((d) => d.status === 'rejected' || d.status === 'expired') ? { state: 'Needs a new file', tone: 'warning' } : { state: 'Not complete', tone: 'warning' };
  return status === 'pending_review' ? { state: 'Under review', tone: 'neutral' } : { state: 'Added', tone: 'neutral' };
}

export function verificationChecks(draft: VendorProfileDraft, rules: PresenceRules, phone: { onFile: boolean; verified: boolean }): Check[] {
  const has = (tier: 'id' | 'business') => draft.verificationTiers.includes(tier) || draft.verificationTiers.includes('trusted');
  const services = selectedServicesForRules(draft);
  const approved = draft.status === 'approved';
  const checks: Check[] = [
    // Every new vendor is given the phone level by itself, so only a code they really typed counts as verified.
    { label: 'Phone number', ...(phone.verified ? { state: 'Verified', tone: 'good' as const } : { state: phone.onFile ? 'On file' : 'Not added', tone: 'neutral' as const }) },
    { label: 'ID document', ...filesState(draft.documents, ['government_id', 'selfie_with_id'], draft.status, has('id')) },
  ];
  if (draft.entityType === 'business') checks.push({ label: 'Business documents', ...filesState(draft.documents, ['business_registration', 'business_address_proof'], draft.status, has('business')) });
  const visits = anyPresenceRequired(services, rules);
  checks.push({ label: 'Address', ...(visits ? filesState(draft.documents, ['proof_of_address'], draft.status, approved && has('id') && draft.documents.some((d) => d.kind === 'proof_of_address'))
    : draft.address.trim() ? { state: 'On file', tone: 'neutral' as const } : { state: 'Not added', tone: 'neutral' as const }) });
  if (visits) {
    const filled = draft.guarantorName.trim() !== '' && draft.guarantorRelationship.trim() !== '' && hasGuarantorPhone(draft);
    const files = filesState(draft.documents, ['guarantor_id'], draft.status, approved && filled && draft.documents.some((d) => d.kind === 'guarantor_id'));
    checks.push({ label: 'Guarantor', ...(filled || files.state === 'Not added' ? files : { state: 'Not complete', tone: 'warning' as const }) });
  }
  for (const service of services) {
    if (!service.facts?.regulated) continue;
    const ref = serviceRef(service.categorySlug, service.serviceSlug);
    for (const need of service.facts.requiredDocuments) {
      const files = draft.documents.filter((d) => d.kind === 'licence' && d.serviceRef === ref && d.requirementKey === need.key);
      checks.push({ label: need.label, ...filesState(files, ['licence'], draft.status, approved && files.some((d) => d.status !== 'rejected' && d.status !== 'expired')) });
    }
  }
  return checks;
}

export const STATUS_WORDS: Record<VendorStatus, { word: string; tone: Check['tone'] | 'danger' }> = {
  draft: { word: 'Not sent yet', tone: 'neutral' },
  pending_review: { word: 'In review', tone: 'neutral' },
  needs_info: { word: 'Needs action', tone: 'warning' },
  rejected: { word: 'Needs action', tone: 'warning' },
  approved: { word: 'Approved', tone: 'good' },
  suspended: { word: 'Suspended', tone: 'danger' },
};
