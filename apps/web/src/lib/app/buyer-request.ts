import { z } from 'zod';
import type { InvolvementMode } from './types';

export const BUYER_REQUEST_STEPS = [
  'category',
  'type',
  'services',
  'details',
  'date',
  'location',
  'budget',
  'involvement',
  'review',
] as const;

export type BuyerRequestStepId = (typeof BUYER_REQUEST_STEPS)[number];

export type BuyerRequestItem = {
  serviceSlug: string;
  quantity: number;
  attributes: Record<string, string | number | boolean>;
};

export type BuyerRequestDraft = {
  catalogVersion: number;
  categorySlug: string;
  typeSlug: string;
  items: BuyerRequestItem[];
  /** Shared attribute answers from buildRequestSchema (non-dimension). */
  attributes: Record<string, string | number | boolean>;
  startDate: string;
  endDate: string;
  startTime: string;
  stateSlug: string;
  locationSlug: string;
  /** Private until booking. */
  venueText: string;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  involvement: InvolvementMode;
  currentStep: BuyerRequestStepId;
  updatedAt: string;
};

export const buyerRequestItemSchema = z.object({
  serviceSlug: z.string().min(1),
  quantity: z.number().positive('Enter a quantity.'),
  attributes: z.record(z.union([z.string(), z.number(), z.boolean()])),
});

export const buyerRequestDraftSchema = z.object({
  catalogVersion: z.number().int().nonnegative(),
  categorySlug: z.string().min(1, 'Pick a category.'),
  typeSlug: z.string().min(1, 'Pick a type.'),
  items: z.array(buyerRequestItemSchema).min(1, 'Pick at least one service.'),
  attributes: z.record(z.union([z.string(), z.number(), z.boolean()])),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  startTime: z.string().max(8).optional().or(z.literal('')),
  stateSlug: z.string().min(1, 'Pick a state.'),
  locationSlug: z.string().min(1, 'Pick a location.'),
  venueText: z.string().max(240).optional().or(z.literal('')),
  budgetMinMinor: z.number().int().nonnegative().nullable(),
  budgetMaxMinor: z.number().int().nonnegative().nullable(),
  involvement: z.enum(['match', 'relay', 'assist', 'autopilot']),
  currentStep: z.enum(BUYER_REQUEST_STEPS),
  updatedAt: z.string().min(1),
});

/** How much the chosen services call for a visit before the job price. */
export type InspectionNeed = 'none' | 'optional' | 'required' | 'viewing';

export function inspectionNeed(
  services: ReadonlyArray<{ slug: string; inspection_mode?: 'none' | 'optional' | 'required' }>,
): InspectionNeed {
  if (services.some((s) => s.slug === 'property-viewing')) return 'viewing';
  if (services.some((s) => s.inspection_mode === 'required')) return 'required';
  if (services.some((s) => s.inspection_mode === 'optional')) return 'optional';
  return 'none';
}

/** Ticked for the buyer where the service usually needs a visit; a viewing is the visit itself. */
export function wantsInspection(attributes: BuyerRequestDraft['attributes'], need: InspectionNeed): boolean {
  if (need === 'none') return false;
  if (need === 'viewing') return true;
  const chosen = attributes.inspection_requested;
  return typeof chosen === 'boolean' ? chosen : need === 'required';
}

/** The answers as they are sent: the choice made explicit, no leftovers from another service. */
export function attributesToSend(
  attributes: BuyerRequestDraft['attributes'],
  need: InspectionNeed,
): BuyerRequestDraft['attributes'] {
  const rest = { ...attributes };
  for (const key of ['inspection_requested', 'inspection_date', 'inspection_time', 'preferred_slots']) delete rest[key];
  if (need === 'none') return rest;
  if (!wantsInspection(attributes, need)) return { ...rest, inspection_requested: false };
  const { inspection_date: date, inspection_time: time } = attributes;
  return {
    ...rest,
    inspection_requested: true,
    ...(date ? { inspection_date: date } : {}),
    ...(time ? { inspection_time: time } : {}),
  };
}

/** Today in Lagos (UTC+1, no daylight saving) as YYYY-MM-DD. */
export function lagosToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);
}

export function emptyBuyerRequestDraft(
  partial?: Partial<BuyerRequestDraft>,
): BuyerRequestDraft {
  const now = new Date().toISOString();
  return {
    catalogVersion: 0,
    categorySlug: '',
    typeSlug: '',
    items: [],
    attributes: {},
    startDate: '',
    endDate: '',
    startTime: '',
    stateSlug: '',
    locationSlug: '',
    venueText: '',
    budgetMinMinor: null,
    budgetMaxMinor: null,
    involvement: 'match',
    currentStep: 'category',
    updatedAt: now,
    ...partial,
  };
}

export function stepIndex(step: BuyerRequestStepId): number {
  return BUYER_REQUEST_STEPS.indexOf(step);
}

export function nextBuyerStep(step: BuyerRequestStepId): BuyerRequestStepId | null {
  const index = stepIndex(step);
  return index >= 0 && index < BUYER_REQUEST_STEPS.length - 1
    ? BUYER_REQUEST_STEPS[index + 1]!
    : null;
}

export function previousBuyerStep(step: BuyerRequestStepId): BuyerRequestStepId | null {
  const index = stepIndex(step);
  return index > 0 ? BUYER_REQUEST_STEPS[index - 1]! : null;
}

export function validateBuyerStep(
  step: BuyerRequestStepId,
  draft: BuyerRequestDraft,
  options?: { locationRequired?: boolean; inspection?: InspectionNeed; scheduled?: boolean },
): string | null {
  const locationRequired = options?.locationRequired ?? true;

  switch (step) {
    case 'category':
      return draft.categorySlug ? null : 'Pick a category.';
    case 'type':
      return draft.typeSlug ? null : 'Pick a type.';
    case 'services':
      return draft.items.length > 0 ? null : 'Pick at least one service.';
    case 'details': {
      for (const item of draft.items) {
        if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
          return 'Enter a quantity for each service.';
        }
      }
      const need = options?.inspection ?? 'none';
      if (wantsInspection(draft.attributes, need)) {
        const date = String(draft.attributes.inspection_date ?? '');
        const what = need === 'viewing' ? 'viewing' : 'inspection';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !draft.attributes.inspection_time) {
          return `Pick a date and time for the ${what}.`;
        }
        if (date < lagosToday()) {
          return `The ${what} date has passed. Pick another day.`;
        }
      }
      return null;
    }
    case 'date':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.startDate)) {
        return 'Pick a date.';
      }
      if (draft.endDate && draft.endDate < draft.startDate) {
        return 'End date must be on or after the start date.';
      }
      if (options?.scheduled) {
        if (!draft.startTime) return 'Pick a pickup time.';
        if (draft.venueText.trim().length < 3) return 'Say where to pick you up.';
        const flight = String(draft.items[0]?.attributes.flight_number ?? '').replace(/\s+/g, '');
        if (flight && !/^(?=.*[A-Za-z])[A-Za-z0-9]{2}\d{1,4}$/.test(flight)) return 'Check the flight number, for example AB123, or leave it blank.';
      }
      return null;
    case 'location':
      if (!locationRequired) {
        return null;
      }
      if (!draft.stateSlug) {
        return 'Pick a state.';
      }
      if (!draft.locationSlug) {
        return 'Pick a location.';
      }
      return null;
    case 'budget': {
      if (
        draft.budgetMinMinor !== null &&
        draft.budgetMaxMinor !== null &&
        draft.budgetMinMinor > draft.budgetMaxMinor
      ) {
        return 'Minimum budget cannot be above maximum.';
      }
      return null;
    }
    case 'involvement':
      return draft.involvement ? null : 'Pick how involved AskAlert should be.';
    case 'review':
      return null;
    default:
      return null;
  }
}

const DRAFT_KEY_PREFIX = 'askalert.buyer-request.draft.v1:';

export function buyerDraftStorageKey(categorySlug: string): string {
  return `${DRAFT_KEY_PREFIX}${categorySlug || 'any'}`;
}

export function readBuyerDraft(categorySlug: string): BuyerRequestDraft | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(buyerDraftStorageKey(categorySlug));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as BuyerRequestDraft;
    return emptyBuyerRequestDraft(parsed);
  } catch {
    return null;
  }
}

export function writeBuyerDraft(draft: BuyerRequestDraft): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.setItem(
      buyerDraftStorageKey(draft.categorySlug || 'any'),
      JSON.stringify({ ...draft, updatedAt: new Date().toISOString() }),
    );
  } catch {
    // Ignore quota failures.
  }
}

export function clearBuyerDraft(categorySlug: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.removeItem(buyerDraftStorageKey(categorySlug));
  } catch {
    // Ignore.
  }
}
