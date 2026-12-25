/** Deno-local mirror of @askalert/conversation create-request helpers. */
import { quantityPhrase } from './whatsapp-bundle.js';

type CaptureDraft = {
  categorySlug: string | null;
  typeSlug: string | null;
  items: Array<{ serviceSlug: string; quantity: number | null }>;
  startDate: string | null;
  stateSlug: string | null;
  locationSlug: string | null;
  budgetMaxMinor: number | null;
  involvement: 'match' | 'relay' | 'assist' | 'autopilot' | null;
  startTime?: string | null;
  venueText?: string | null;
  flightNumber?: string | null;
};

function summarizeDraft(draft: CaptureDraft): string {
  const services = draft.items
    .map((item) => quantityPhrase(draft.categorySlug, item.serviceSlug, item.quantity))
    .join(', ');
  return [
    'Please confirm your ask:',
    `• ${draft.categorySlug ?? 'Category'} · ${draft.typeSlug ?? 'Type'}`,
    `• ${services || 'No services'}`,
    `• ${draft.startDate ?? 'Date TBD'} · ${draft.locationSlug ?? 'Location TBD'}`,
    draft.budgetMaxMinor != null
      ? `• Budget up to ₦${Math.round(draft.budgetMaxMinor / 100).toLocaleString('en-NG')}`
      : '• Budget not set',
    `• Mode: ${draft.involvement ?? 'match'}`,
  ].join('\n');
}

function buildRequestRef(): string {
  return `WA-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

/** Returns true when the draft has enough info to create a stub (no items needed). */
export function canCreateStub(draft: CaptureDraft): boolean {
  return !!(draft.categorySlug && draft.locationSlug);
}

export function buildCreateRequestRow(input: {
  draft: CaptureDraft;
  whatsappBuyerId: string;
  whatsappIdentityId: string;
  buyerUserId?: string | null;
  /** The published catalog version the buyer chose from. 0 means the built-in seed. */
  catalogVersion?: number;
}) {
  const draft = input.draft;
  if (
    !draft.categorySlug ||
    !draft.typeSlug ||
    draft.items.length === 0 ||
    !draft.startDate ||
    !draft.stateSlug ||
    !draft.locationSlug ||
    !draft.involvement
  ) {
    return null;
  }
  const items = draft.items
    .filter((item) => item.quantity != null && item.quantity > 0)
    .map((item) => ({
      serviceSlug: item.serviceSlug,
      quantity: item.quantity as number,
      attributes: (draft.flightNumber ? { flight_number: draft.flightNumber } : {}) as Record<string, string>,
    }));
  if (items.length === 0) return null;

  const needPayload = {
    catalogVersion: input.catalogVersion ?? 0,
    categorySlug: draft.categorySlug,
    typeSlug: draft.typeSlug,
    items,
    attributes: {},
    startDate: draft.startDate,
    endDate: '',
    startTime: draft.startTime ?? '',
    stateSlug: draft.stateSlug,
    locationSlug: draft.locationSlug,
    venueText: draft.venueText ?? '',
    budgetMinMinor: null as number | null,
    budgetMaxMinor: draft.budgetMaxMinor,
    involvement: draft.involvement,
    summary: summarizeDraft(draft),
  };

  return {
    requestSource: 'whatsapp' as const,
    buyerUserId: input.buyerUserId ?? null,
    whatsappBuyerId: input.whatsappBuyerId,
    whatsappIdentityId: input.whatsappIdentityId,
    categorySlug: needPayload.categorySlug,
    areaSlug: needPayload.locationSlug,
    budgetMaxMinor: needPayload.budgetMaxMinor,
    currency: 'NGN' as const,
    status: 'active' as const,
    needPayload,
    requestRef: buildRequestRef(),
  };
}
