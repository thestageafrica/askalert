/** "Send it again": a past request as a new draft. The service, the details and the area are kept; the day and the time are asked again. */
import { CATALOG_STRUCTURE_VERSION } from '@askalert/catalog';
import { listGeoSeedNodes, type GeoNode } from '@askalert/geo';
import { emptyBuyerRequestDraft, type BuyerRequestDraft, type BuyerRequestStepId } from './buyer-request';
import { detailFields, flowSteps, isScheduled, unanswered, type RequestPlan } from './request-plan';
import type { AppRequest } from './types';

export type AgainDraft = {
  draft: BuyerRequestDraft;
  /** What is different since last time, in plain words. */
  changes: string[];
  /** The only steps to ask before the review. */
  ask: BuyerRequestStepId[];
};

export const againHref = (requestId: string): string => `/app/new/again/?id=${encodeURIComponent(requestId)}`;

/** Asked again each time, never copied. */
const FRESH = new Set(['inspection_date', 'inspection_time', 'preferred_slots', 'flight_number']);

export function draftFromPast(request: AppRequest, plan: RequestPlan, places: readonly GeoNode[] = listGeoSeedNodes()): AgainDraft {
  const past = request.payload;
  const changes: string[] = [];
  const ask = new Set<BuyerRequestStepId>();
  const { tree } = plan;
  const active = tree.types.filter((type) => type.status === 'active');
  const offered = (slug: string) => active.some((type) => type.services.some((s) => s.slug === slug && s.status === 'active'));

  const before = past?.items ?? [];
  const items = before.filter((item) => offered(item.serviceSlug));
  for (const gone of before.filter((item) => !offered(item.serviceSlug))) changes.push(`${gone.serviceName || 'One service'} is not offered any more.`);

  const holds = (slug: string) => active.find((t) => t.slug === slug && items.every((item) => t.services.some((s) => s.slug === item.serviceSlug)));
  const fitting = active.filter((type) => holds(type.slug));
  const type = (past?.typeSlug ? holds(past.typeSlug) : undefined) ?? (fitting.length === 1 ? fitting[0] : undefined);
  if (!type) {
    if (past?.typeSlug) changes.push(`The list of choices for ${(tree.typeLabel || 'type').toLowerCase()} has changed.`);
    ask.add('type');
  }
  if (items.length === 0) ask.add('services');

  // Older requests kept the area as "lagos:lekki-phase-1".
  const area = past?.location?.locationSlug?.replace(/^[a-z-]+:/, '');
  const place = places.find((node) => node.slug === area && node.status === 'active');
  if (!place && plan.locationRule !== 'none') {
    if (area) changes.push('That area is not in our list any more. Pick the closest one.');
    ask.add('location');
  }

  let draft = emptyBuyerRequestDraft({
    categorySlug: tree.categorySlug,
    catalogVersion: CATALOG_STRUCTURE_VERSION,
    typeSlug: type?.slug ?? '',
    items: items.map((item) => ({
      serviceSlug: item.serviceSlug,
      quantity: Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 1,
      attributes: Object.fromEntries(Object.entries(item.attributes ?? {}).filter(([key]) => !FRESH.has(key))),
    })),
    attributes: Object.fromEntries(Object.entries(past?.attributes ?? {}).filter(([key]) => !FRESH.has(key))),
    stateSlug: place ? stateOf(place, places) : '',
    locationSlug: place?.slug ?? '',
    venueText: past?.location?.venueText ?? '',
    budgetMinMinor: past?.budgetMinMinor ?? null,
    budgetMaxMinor: past?.budgetMaxMinor ?? null,
    involvement: request.involvement,
    currentStep: 'review',
  });

  // Answers to questions that are gone are left behind; a new question, or an answer that is not offered any more, is asked.
  const fields = detailFields(plan, draft);
  const known = new Set(['problem', 'inspection_requested', ...fields.flatMap((f) => ('key' in f ? [f.key] : []))]);
  draft = { ...draft, attributes: Object.fromEntries(Object.entries(draft.attributes).filter(([key]) => known.has(key))) };
  const missing = unanswered(plan, draft);
  if (type && items.length > 0 && missing.length > 0) {
    changes.push(...missing.map((label) => `We now need to know: ${label}`));
    ask.add('details');
  }
  // A pickup place belongs to the pickup, which is new each time.
  if (isScheduled(draft)) ask.add('date');

  const steps = flowSteps(plan, draft);
  const list = steps.filter((step) => ask.has(step));
  // With no type or service the details are not known yet, so they are asked too.
  if (list.includes('type') || list.includes('services')) {
    for (const step of ['services', 'details'] as const) if (steps.includes(step) && !list.includes(step) && (step === 'details' || items.length === 0)) list.push(step);
    list.sort((a, b) => steps.indexOf(a) - steps.indexOf(b));
  }
  return { draft: { ...draft, currentStep: list[0] ?? 'review' }, changes, ask: list };
}

function stateOf(place: GeoNode, places: readonly GeoNode[]): string {
  const byId = new Map(places.map((node) => [node.id, node]));
  for (let at: GeoNode | undefined = place, i = 0; at && i < 6; i += 1) {
    if (at.level === 'state') return at.slug;
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  return '';
}
