/**
 * Which questions a request asks, for the services chosen. The flow, the checks before Continue, "Send it again" and the automated
 * walk through the whole catalog all read this one list, so a step with nothing to answer cannot be shown.
 */
import { bookingKindOf, buildRequestSchema, buildSnapshotFromSeed, findCatalogSeedBySlug, isServiceOffered, quantityRules, resolveCatalogTree, type CatalogVersionSnapshot, type RequestQuestion, type ResolvedCatalogTree } from '@askalert/catalog';
import type { LocationRule } from '@askalert/geo';
import { BUYER_REQUEST_STEPS, inspectionNeed, validateBuyerStep, type BuyerRequestDraft, type BuyerRequestStepId, type InspectionNeed } from './buyer-request';

export type RequestPlan = { tree: ResolvedCatalogTree; snapshot: CatalogVersionSnapshot; locationRule: LocationRule; /** The category came with the page. */ presetCategory: boolean };

export type DetailField =
  /** What is wrong or wanted, with the visit where the service has one. */
  | { kind: 'job'; need: Exclude<InspectionNeed, 'none'>; required: boolean }
  | { kind: 'quantity'; serviceSlug: string; name: string; label: string; hint: string | null; max: number | null }
  | { kind: 'text' | 'number' | 'date' | 'words'; key: string; label: string; required: boolean }
  | { kind: 'choice'; key: string; label: string; required: boolean; options: Array<{ value: string | boolean; label: string }> };

const SERVICE_WORDS = 'problem';
/** Asked as a photo on the next step, not as text. */
const ASKED_AS_PHOTOS = new Set(['reference_photos']);

export const chosenServices = (tree: ResolvedCatalogTree, draft: Pick<BuyerRequestDraft, 'items'>) =>
  draft.items
    .map((item) => tree.types.flatMap((type) => type.services).find((row) => row.slug === item.serviceSlug))
    .filter((service): service is NonNullable<typeof service> => Boolean(service));

export const planNeed = (plan: Pick<RequestPlan, 'tree'>, draft: BuyerRequestDraft): InspectionNeed => inspectionNeed(chosenServices(plan.tree, draft));
export const isScheduled = (draft: BuyerRequestDraft): boolean => bookingKindOf(draft.categorySlug, draft.items[0]?.serviceSlug) === 'scheduled_service';

function questions(plan: Pick<RequestPlan, 'snapshot'>, draft: BuyerRequestDraft): RequestQuestion[] {
  if (!draft.typeSlug || draft.items.length === 0) return [];
  return buildRequestSchema(plan.snapshot, draft.typeSlug, draft.items.map((item) => item.serviceSlug)).attributeQuestions;
}

/** What the day is called for this service: "Check-in date", "Event date". Null for the ordinary "Date", and for a pickup. */
export const dayLabel = (plan: Pick<RequestPlan, 'snapshot'>, draft: BuyerRequestDraft): string | null =>
  isScheduled(draft) ? null : (questions(plan, draft).find((q) => q.type === 'date' && q.required)?.label ?? null);

export const wordOption = (option: string): string => {
  const words = option.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Everything asked on the details step, in order. Empty when the services need nothing more. */
export function detailFields(plan: Pick<RequestPlan, 'tree' | 'snapshot'>, draft: BuyerRequestDraft): DetailField[] {
  const need = planNeed(plan, draft);
  const asked = questions(plan, draft);
  const fields: DetailField[] = [];
  if (need !== 'none') fields.push({ kind: 'job', need, required: asked.some((q) => q.key === SERVICE_WORDS && q.required) });
  for (const service of chosenServices(plan.tree, draft)) {
    const rules = quantityRules(draft.categorySlug, service.slug);
    if (rules.mode === 'none' || service.inspection_mode === 'required') continue;
    const range = rules.suggestedMin != null && rules.suggestedMax != null && rules.suggestedMin < rules.suggestedMax ? `Most people choose ${rules.suggestedMin} to ${rules.suggestedMax}.` : null;
    fields.push({
      kind: 'quantity', serviceSlug: service.slug, name: service.name, max: rules.max,
      label: rules.plural ? `How many ${rules.plural} for ${service.name}?` : `How many for ${service.name}?`,
      hint: [range, rules.max != null ? `Up to ${rules.max}.` : null].filter(Boolean).join(' ') || null,
    });
  }
  const day = dayLabel(plan, draft);
  for (const q of asked) {
    // The main day and the area have steps of their own.
    if (q.type === 'area' || ASKED_AS_PHOTOS.has(q.key) || (q.type === 'date' && q.label === day)) continue;
    if (q.key === SERVICE_WORDS) {
      if (need === 'none') fields.push({ kind: 'words', key: q.key, label: q.label, required: q.required });
      continue;
    }
    const base = { key: q.key, label: q.label, required: q.required };
    if (q.type === 'boolean') fields.push({ ...base, kind: 'choice', options: [{ value: true, label: 'Yes' }, { value: false, label: 'No' }] });
    else if ((q.options?.length ?? 0) > 0) fields.push({ ...base, kind: 'choice', options: (q.options ?? []).map((value) => ({ value, label: wordOption(value) })) });
    else fields.push({ ...base, kind: q.type === 'date' ? 'date' : q.type === 'number' ? 'number' : 'text' });
  }
  return fields;
}

/** The free words were already asked on the details step, so the photos step does not ask for them again. */
export const wordsAsked = (plan: Pick<RequestPlan, 'tree' | 'snapshot'>, draft: BuyerRequestDraft): boolean =>
  detailFields(plan, draft).some((f) => f.kind === 'job' || f.kind === 'words');

/** The steps this request has, in order. Until a service is picked the usual ones are counted. */
export function flowSteps(plan: RequestPlan, draft: BuyerRequestDraft): BuyerRequestStepId[] {
  return BUYER_REQUEST_STEPS.filter((step) => {
    if (step === 'category') return !plan.presetCategory;
    if (step === 'details') return draft.items.length === 0 || detailFields(plan, draft).length > 0;
    // A viewing is the visit itself: its day was given with it.
    if (step === 'date') return planNeed(plan, draft) !== 'viewing';
    if (step === 'location') return plan.locationRule !== 'none';
    return true;
  });
}

export function stepAfter(steps: readonly BuyerRequestStepId[], step: BuyerRequestStepId): BuyerRequestStepId | null {
  const at = BUYER_REQUEST_STEPS.indexOf(step);
  return steps.find((s) => BUYER_REQUEST_STEPS.indexOf(s) > at) ?? null;
}
export function stepBefore(steps: readonly BuyerRequestStepId[], step: BuyerRequestStepId): BuyerRequestStepId | null {
  const at = BUYER_REQUEST_STEPS.indexOf(step);
  return [...steps].reverse().find((s) => BUYER_REQUEST_STEPS.indexOf(s) < at) ?? null;
}

const answered = (value: unknown): boolean => value !== undefined && String(value).trim() !== '';

/** Required questions with no answer, or with one that is not offered any more. */
export function unanswered(plan: Pick<RequestPlan, 'tree' | 'snapshot'>, draft: BuyerRequestDraft): string[] {
  return detailFields(plan, draft).flatMap((f) => {
    if (f.kind === 'quantity') {
      const n = draft.items.find((item) => item.serviceSlug === f.serviceSlug)?.quantity ?? 0;
      return Number.isInteger(n) && n > 0 && (f.max == null || n <= f.max) ? [] : [f.label];
    }
    if (f.kind === 'job') return f.required && !answered(draft.attributes[SERVICE_WORDS]) ? ['What is wrong'] : [];
    const value = draft.attributes[f.key];
    if (!answered(value)) return f.required ? [f.label] : [];
    return f.kind === 'choice' && !f.options.some((o) => o.value === value) ? [f.label] : [];
  });
}

/** What stops this step, in plain words. Null when it can go on. */
export function stepProblem(plan: RequestPlan, step: BuyerRequestStepId, draft: BuyerRequestDraft): string | null {
  if (step === 'details') {
    const bad = draft.items.find((item) => !Number.isInteger(item.quantity) || item.quantity <= 0);
    if (bad) return `Enter how many for ${chosenServices(plan.tree, { items: [bad] })[0]?.name ?? 'each service'}. Use a whole number.`;
    const missing = unanswered(plan, draft)[0];
    if (missing) return missing.endsWith('?') ? `Check your answer: ${missing}` : `Fill in: ${missing}.`;
  }
  return validateBuyerStep(step, draft, { locationRequired: plan.locationRule !== 'none', inspection: planNeed(plan, draft), scheduled: isScheduled(draft) });
}

/** The day of a viewing is also the day of the request. */
export function withViewingDay(plan: Pick<RequestPlan, 'tree'>, draft: BuyerRequestDraft): BuyerRequestDraft {
  if (planNeed(plan, draft) !== 'viewing') return draft;
  return { ...draft, startDate: String(draft.attributes.inspection_date ?? ''), startTime: String(draft.attributes.inspection_time ?? ''), endDate: '' };
}

/** The questions of one category. `offered` narrows it to what one vendor does; null is everything. */
export function treeFor(seed: NonNullable<ReturnType<typeof findCatalogSeedBySlug>>, offered: readonly string[] | null = null): ResolvedCatalogTree {
  const services = seed.services.filter((s) => isServiceOffered(seed.category_slug, s.slug) && (!offered || offered.includes(s.slug)));
  const tree = resolveCatalogTree(buildSnapshotFromSeed({ ...seed, services }));
  return offered ? { ...tree, types: tree.types.filter((type) => type.services.length > 0) } : tree;
}
