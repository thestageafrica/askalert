export type InvolvementMode = 'match' | 'relay' | 'assist' | 'autopilot';

export type RequestStatus = 'searching' | 'asking' | 'quotes_ready' | 'booked' | 'completed';

export type AppBooking = {
  id: string;
  status: string;
  totalMinor: number;
  vendorName: string;
  /** The vendor's profile. */
  vendorId?: string | null;
  /** Where the booking stands. The stored status stays "awaiting payment" until the job itself is paid, also after a paid visit. */
  stage?: string | null;
  visitAt?: string | null;
  scheduledAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  buyerConfirmedAt?: string | null;
  /** The server's answer to "may the buyer confirm it now?". Read it with canConfirmJob. */
  canConfirm?: boolean;
  stateVersion?: number | null;
  warrantyEndsAt?: string | null;
  slotLabel?: string | null;
  hasReview?: boolean;
};

export type AppInspectionBooking = {
  id: string;
  quoteId?: string | null;
  state: string;
  feeMinor: number;
  checkInCode?: string | null;
  scheduledAt?: string | null;
  feePaidAt?: string | null;
  hasReview?: boolean;
};

export type Quote = {
  id: string;
  /** The vendor's profile, for the card and the chat. */
  vendorId?: string;
  vendorAlias: string;
  verified: boolean;
  priceMinor: number;
  availability: string;
  /** Average review rating when the vendor has reviews; null if none yet. */
  rating: number | null;
  reason: string;
  recommended?: boolean;
  kind?: 'price' | 'inspection';
  quoteKind?: 'instant' | 'rate_card' | 'custom' | 'inspection_offer';
  breakdown?: Record<string, unknown>;
  /** 1 for the first version; higher when the vendor updated it. */
  revision?: number;
  validUntil?: string | null;
  badges?: string[];
  responseTimeMinutes?: number | null;
  ratingCount?: number;
  inspectionFeeMinor?: number;
  earliestSlot?: string;
  distanceKm?: number;
  fromPriceMinor?: number;
  creditValidDays?: number;
};

export type ChatMedia = {
  id: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  url: string;
  bytes: number;
};

export type ChatMessage = {
  id: string;
  from: 'buyer' | 'vendor' | 'system' | 'agent' | 'staff';
  text: string;
  at: string;
  filtered?: boolean;
  deliveredAt?: string;
  readAt?: string;
  media?: ChatMedia[];
  /** Photos sent in a live chat. They open only once the safety check has passed. */
  photos?: ChatPhoto[];
  /** Shown under a message the sender sent that is being checked, or was not sent. */
  notice?: string | null;
};

/** A photo or a voice note in a chat. */
export type ChatPhoto = {
  id: string;
  kind: 'image' | 'voice';
  status: 'scanning' | 'clean' | 'rejected' | 'not_scanned' | 'review';
  path: string | null;
  /** Voice notes: length and file type. */
  seconds: number | null;
  mime: string | null;
  /** Why it was not accepted. Only its sender gets this. */
  reason: string | null;
  /** The small picture for the chat list. Null for photos sent without one. */
  thumb: string | null;
};

export type AppRequestItem = {
  serviceSlug: string;
  serviceName: string;
  quantity: number;
  attributes: Record<string, string | number | boolean>;
};

export type AppRequestLocation = {
  stateSlug: string;
  locationSlug: string;
  venueText?: string;
};

/** Structured buyer request (Prompt 44). Legacy flat `answers` kept for older rows. */
export type AppRequestPayload = {
  catalogVersion: number;
  typeSlug: string;
  typeName: string;
  items: AppRequestItem[];
  attributes: Record<string, string | number | boolean>;
  startDate: string;
  endDate?: string;
  startTime?: string;
  location: AppRequestLocation;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  /** The one vendor this goes to, when the buyer came by that vendor's link. */
  forVendor?: string;
  /** The one vendor the buyer asked, from Saved vendors or the vendor's page. */
  askVendor?: string;
};

/** How a request ended without the job being done. 'expired': it ran out of time. */
export type RequestEnding = 'refunded' | 'cancelled' | 'expired';

export type AppRequest = {
  id: string;
  categorySlug: string;
  categoryName: string;
  title: string;
  status: RequestStatus;
  /** A dispute on this request's booking is open or being reviewed. */
  underReview?: boolean;
  /** What a decided dispute, or a cancellation, left behind. Shown instead of the usual status. */
  ended?: RequestEnding;
  involvement: InvolvementMode;
  answers: Record<string, unknown>;
  payload?: AppRequestPayload;
  createdAt: string;
  quotes: Quote[];
  chatId: string;
  booking?: AppBooking | null;
  inspectionBooking?: AppInspectionBooking | null;
};

export type AppRequestDetailService = {
  slug: string;
  name: string;
  quantity: number;
  unit: string;
  notes?: string | null;
};

export type AppRequestDetail = {
  id: string;
  requestRef?: string | null;
  status: string;
  lifecycle?: string | null;
  createdAt: string;
  title: string;
  category: { slug: string; name: string };
  type?: { slug: string; name: string } | null;
  location: { areaSlug: string; areaName: string };
  budgetMinMinor?: number | null;
  budgetMaxMinor?: number | null;
  currency: string;
  services: AppRequestDetailService[];
  startDate?: string | null;
  startTime?: string | null;
  notes?: string | null;
};

export type ChatThread = {
  id: string;
  requestId: string;
  /** When set with a live Supabase request id, chat uses conversation hub RPCs. */
  vendorProfileId?: string;
  vendorAlias: string;
  missionTag: string;
  agentInControl: boolean;
  unreadCount: number;
  typing?: boolean;
  messages: ChatMessage[];
};

export type AccountSettings = {
  phone: string;
  notifyQuotes: boolean;
  notifyChat: boolean;
  notifyMarketing: boolean;
  language: 'en' | 'pidgin';
  savedReplies: string[];
  quietHoursStart?: string;
  quietHoursEnd?: string;
};
