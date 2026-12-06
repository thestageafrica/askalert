import type {
  VendorDeskFilter,
  VendorLead,
  VendorLeadStatus,
  VendorQuote,
  VendorQuoteKind,
  VendorQuoteStatus,
} from './types';
import type { ServiceRateCard, VendorProfileDraft } from './types';

export const DESK_FILTERS: Array<{ id: VendorDeskFilter; label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'quoted', label: 'Quoted' },
  { id: 'in_conversation', label: 'In conversation' },
  { id: 'accepted', label: 'Accepted' },
  { id: 'declined', label: 'Declined' },
  { id: 'expired', label: 'Expired' },
];

export function deskFilterForLead(lead: VendorLead): VendorDeskFilter {
  if (lead.status === 'expired') {
    return 'expired';
  }
  if (lead.status === 'declined') {
    return 'declined';
  }
  if (lead.status === 'accepted' || lead.status === 'booked') {
    return 'accepted';
  }
  if (lead.status === 'questioned') {
    return 'in_conversation';
  }
  if (lead.status === 'quoted' || lead.activeQuote) {
    return 'quoted';
  }
  return 'open';
}

export function filterDeskLeads(
  leads: VendorLead[],
  filter: VendorDeskFilter,
  query: string,
): VendorLead[] {
  const needle = query.trim().toLowerCase();
  return leads.filter((lead) => {
    if (deskFilterForLead(lead) !== filter) {
      return false;
    }
    if (!needle) {
      return true;
    }
    const haystack = [
      lead.title,
      lead.summary,
      lead.area,
      lead.categoryName,
      lead.buyerAlias ?? '',
      lead.activeQuote?.status ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function quoteNextAction(quote: {
  status: VendorQuoteStatus;
  validUntil?: string | null;
}): string {
  switch (quote.status) {
    case 'sent':
      return 'Waiting for the buyer to view';
    case 'viewed':
      return 'Buyer saw it — wait or revise';
    case 'countered':
      return 'Buyer countered — revise or ask a question';
    case 'accepted':
      return 'Accepted — open Bookings';
    case 'declined':
      return 'Declined — review and move on';
    case 'expired':
      return 'Expired — send a fresh quote if the lead is open';
    case 'withdrawn':
      return 'Withdrawn — send a new quote if needed';
    default:
      return 'Check the lead';
  }
}

export function formatExpiryCountdown(expiresAt: string | null | undefined, nowMs = Date.now()): string | null {
  if (!expiresAt) {
    return null;
  }
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) {
    return null;
  }
  const delta = end - nowMs;
  if (delta <= 0) {
    return 'Expired';
  }
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 60) {
    return `${minutes}m left`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours}h left`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d left`;
}

export function rateCardPriceForLead(
  draft: VendorProfileDraft,
  lead: VendorLead,
): { amountMinor: number; card: ServiceRateCard | null } | null {
  const active = draft.serviceRateCards.find(
    (card) => card.categorySlug === lead.categorySlug && card.status === 'active',
  );
  if (active) {
    const amount =
      active.priceMinor ??
      active.packages[0]?.priceMinor ??
      active.bands[0]?.priceMinor ??
      null;
    if (amount != null && amount > 0) {
      return { amountMinor: amount, card: active };
    }
  }
  const legacy = (draft.rateCards ?? []).find((card) => card.categorySlug === lead.categorySlug);
  if (legacy?.startingPriceMinor) {
    return { amountMinor: legacy.startingPriceMinor, card: null };
  }
  if (lead.budgetMinor > 0) {
    return { amountMinor: lead.budgetMinor, card: active ?? null };
  }
  return null;
}

export function openQuotesAndDeals(leads: VendorLead[]): Array<{
  lead: VendorLead;
  quote: NonNullable<VendorLead['activeQuote']> | VendorQuote;
  lastActivityAt: string;
  nextAction: string;
}> {
  const rows: Array<{
    lead: VendorLead;
    quote: NonNullable<VendorLead['activeQuote']> | VendorQuote;
    lastActivityAt: string;
    nextAction: string;
  }> = [];

  for (const lead of leads) {
    const filter = deskFilterForLead(lead);
    if (filter !== 'quoted' && filter !== 'in_conversation' && filter !== 'accepted') {
      continue;
    }
    const quote =
      lead.activeQuote ??
      lead.quotes?.find((item) =>
        ['sent', 'viewed', 'countered', 'accepted'].includes(item.status),
      ) ??
      null;
    if (!quote) {
      continue;
    }
    rows.push({
      lead,
      quote,
      lastActivityAt: lead.updatedAt ?? lead.createdAt,
      nextAction: quoteNextAction(quote),
    });
  }

  return rows.sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
}

export function mapDbLeadStatus(
  dbStatus: string,
  activeQuote: { status: string } | null | undefined,
): VendorLeadStatus {
  const quoteStatus = activeQuote?.status ?? null;
  if (quoteStatus === 'accepted') {
    return 'accepted';
  }
  if (dbStatus === 'expired' || quoteStatus === 'expired') {
    return 'expired';
  }
  if (dbStatus === 'declined') {
    return 'declined';
  }
  if (dbStatus === 'quoted' || Boolean(activeQuote)) {
    return 'quoted';
  }
  if (dbStatus === 'questioned') {
    return 'questioned';
  }
  return 'new';
}

export function asQuoteStatus(value: string): VendorQuoteStatus {
  switch (value) {
    case 'viewed':
    case 'countered':
    case 'accepted':
    case 'declined':
    case 'expired':
    case 'withdrawn':
      return value;
    default:
      return 'sent';
  }
}

export function asQuoteKind(value: string): VendorQuoteKind {
  switch (value) {
    case 'instant':
    case 'rate_card':
    case 'inspection_offer':
      return value;
    default:
      return 'custom';
  }
}
