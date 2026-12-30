/** A finished draft as the request that is sent. The form, "Send it again" and "Send to <vendor>" all use this one. */
import type { ResolvedCatalogTree } from '@askalert/catalog';
import { attributesToSend, inspectionNeed, type BuyerRequestDraft } from './buyer-request';
import { chosenServices } from './request-plan';
import type { AppRequestPayload, InvolvementMode } from './types';

export function requestInput(tree: ResolvedCatalogTree, draft: BuyerRequestDraft, options: { involvement: InvolvementMode; forVendor?: string; askVendor?: string }) {
  const services = tree.types.flatMap((type) => type.services);
  const nameOf = (slug: string) => services.find((row) => row.slug === slug)?.name ?? slug;
  const typeName = tree.types.find((type) => type.slug === draft.typeSlug)?.name ?? draft.typeSlug;
  const names = draft.items.map((item) => nameOf(item.serviceSlug));
  const payload: AppRequestPayload = {
    catalogVersion: draft.catalogVersion,
    typeSlug: draft.typeSlug,
    typeName,
    items: draft.items.map((item) => ({ serviceSlug: item.serviceSlug, serviceName: nameOf(item.serviceSlug), quantity: item.quantity, attributes: item.attributes })),
    attributes: attributesToSend(draft.attributes, inspectionNeed(chosenServices(tree, draft))),
    startDate: draft.startDate,
    endDate: draft.endDate || undefined,
    startTime: draft.startTime || undefined,
    location: { stateSlug: draft.stateSlug, locationSlug: draft.locationSlug, venueText: draft.venueText || undefined },
    budgetMinMinor: draft.budgetMinMinor,
    budgetMaxMinor: draft.budgetMaxMinor,
    forVendor: options.forVendor,
    askVendor: options.askVendor,
  };
  return {
    categorySlug: tree.categorySlug,
    categoryName: tree.categoryName,
    title: `${typeName} · ${names.slice(0, 2).join(' + ')}${names.length > 2 ? '…' : ''}`,
    involvement: options.involvement,
    answers: { type: draft.typeSlug, services: draft.items.map((item) => item.serviceSlug), location: draft.locationSlug, date: draft.startDate, budgetMaxMinor: draft.budgetMaxMinor },
    payload,
  };
}
