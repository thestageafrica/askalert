import { quantityPhrase } from '@askalert/catalog';
import type { CaptureDraft } from './types';

function shortSummary(draft: CaptureDraft): string {
  const services = draft.items
    .map((item) => quantityPhrase(draft.categorySlug, item.serviceSlug, item.quantity))
    .join(', ');
  return [
    `${draft.categorySlug ?? 'Category'} · ${draft.typeSlug ?? 'Type'}`,
    services || 'No services',
    `${draft.startDate ?? 'Date TBD'} · ${draft.locationSlug ?? 'Location TBD'}`,
  ].join(' · ');
}

/** Multi-line summary for WhatsApp + in-app chat (bullets, not one run-on sentence). */
export function formatDraftSummaryLines(draft: CaptureDraft): string {
  const services = draft.items
    .map((item) => quantityPhrase(draft.categorySlug, item.serviceSlug, item.quantity))
    .join(' · ');
  return [
    `• ${draft.categorySlug ?? 'Category'} · ${draft.typeSlug ?? 'Type'}`,
    `• ${services || 'No services'}`,
    `• ${draft.startDate ?? 'Date TBD'} · ${draft.locationSlug ?? 'Location TBD'}`,
    draft.budgetMaxMinor != null
      ? `• Budget up to ₦${Math.round(draft.budgetMaxMinor / 100).toLocaleString('en-NG')}`
      : '• Budget not set',
    `• Mode: ${draft.involvement ?? 'match'}`,
  ].join('\n');
}

export type NeedPayload = {
  catalogVersion: number;
  categorySlug: string;
  typeSlug: string;
  items: Array<{
    serviceSlug: string;
    quantity: number;
    attributes: Record<string, string | number | boolean>;
  }>;
  attributes: Record<string, string | number | boolean>;
  startDate: string;
  endDate: string;
  startTime: string;
  stateSlug: string;
  locationSlug: string;
  venueText: string;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  involvement: NonNullable<CaptureDraft['involvement']>;
  summary: string;
};

export type CreateRequestInput = {
  draft: CaptureDraft;
  whatsappBuyerId: string;
  whatsappIdentityId: string;
  buyerUserId?: string | null;
  catalogVersion?: number;
};

export type CreateRequestRow = {
  requestSource: 'whatsapp';
  buyerUserId: string | null;
  whatsappBuyerId: string;
  whatsappIdentityId: string;
  categorySlug: string;
  areaSlug: string;
  budgetMaxMinor: number | null;
  currency: 'NGN';
  status: 'active';
  needPayload: NeedPayload;
  requestRef: string;
};

/** Short public reference, e.g. WA-A1B2C3. */
export function buildRequestRef(seed?: string): string {
  const raw =
    seed?.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() ??
    Math.random().toString(36).slice(2, 8).toUpperCase();
  return `WA-${raw.slice(0, 6).padEnd(6, '0')}`;
}

export function draftToNeedPayload(
  draft: CaptureDraft,
  catalogVersion = 0,
): NeedPayload | null {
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
  if (items.length === 0) {
    return null;
  }
  return {
    catalogVersion,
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
    budgetMinMinor: null,
    budgetMaxMinor: draft.budgetMaxMinor,
    involvement: draft.involvement,
    summary: shortSummary(draft),
  };
}

export function buildCreateRequestRow(input: CreateRequestInput): CreateRequestRow | null {
  const needPayload = draftToNeedPayload(input.draft, input.catalogVersion ?? 0);
  if (!needPayload) {
    return null;
  }
  return {
    requestSource: 'whatsapp',
    buyerUserId: input.buyerUserId ?? null,
    whatsappBuyerId: input.whatsappBuyerId,
    whatsappIdentityId: input.whatsappIdentityId,
    categorySlug: needPayload.categorySlug,
    areaSlug: needPayload.locationSlug,
    budgetMaxMinor: needPayload.budgetMaxMinor,
    currency: 'NGN',
    status: 'active',
    needPayload,
    requestRef: buildRequestRef(),
  };
}

export function confirmationMessage(input: {
  requestRef: string;
  summary: string;
  siteUrl: string;
  viewPath?: string;
  summaryLines?: string;
}): string {
  const base = input.siteUrl.replace(/\/$/, '');
  const path = input.viewPath ?? `/app/requests/`;
  const link = `${base}${path.startsWith('/') ? path : `/${path}`}`;
  const detail = input.summaryLines?.trim() || input.summary;
  return [
    `ASKALERT`,
    `Request ${input.requestRef} received.`,
    'Please confirm your ask:',
    detail,
    'We are contacting vendors and will update you here.',
    `View: ${link}`,
  ].join('\n\n');
}
