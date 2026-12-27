import { z } from 'zod';

export const CAPTURE_STEPS = [
  'category',
  'type',
  'services',
  'details',
  'date',
  'time',
  'pickup',
  'flight',
  'location_state',
  'location_place',
  'budget',
  'mode',
  'confirm',
  'done',
  'cancelled',
] as const;

export type CaptureStep = (typeof CAPTURE_STEPS)[number];

export const involvementModeSchema = z.enum(['match', 'relay', 'assist', 'autopilot']);
export type InvolvementMode = z.infer<typeof involvementModeSchema>;

export type CaptureItem = {
  serviceSlug: string;
  quantity: number | null;
};

export type CatalogGapTerm = {
  id: string;
  term: string;
  createdAt: string;
};

export type CaptureDraft = {
  categorySlug: string | null;
  typeSlug: string | null;
  items: CaptureItem[];
  startDate: string | null;
  stateSlug: string | null;
  locationSlug: string | null;
  budgetMaxMinor: number | null;
  involvement: InvolvementMode | null;
  /** Set when the buyer came in through Travel & Tour: the service is already chosen. */
  linkedService?: string | null;
  /** Asked only for a scheduled service. An empty flight number means skipped. */
  startTime?: string | null;
  venueText?: string | null;
  flightNumber?: string | null;
};

export type CaptureSession = {
  id: string;
  step: CaptureStep;
  draft: CaptureDraft;
  pendingServiceLoop: boolean;
  gaps: CatalogGapTerm[];
  history: Array<{ role: 'user' | 'assistant' | 'system'; text: string; at: string }>;
  updatedAt: string;
  /** Bumped whenever a new interactive prompt is sent (stale-tap detection). */
  replyVersion: number;
  /** When true, waiting for Resume/Restart after 24h idle. */
  awaitingResumeChoice?: boolean;
  /** The request already saved from this draft while it waits for an account: submitting again changes it. */
  savedRequestId?: string;
  /** Which optional modes are switched on, set on every message by the caller. Absent means off. */
  offeredModes?: { assist?: boolean; autopilot?: boolean };
};

export type CaptureInbound =
  | { kind: 'text'; text: string }
  | { kind: 'tap'; id: string; title?: string }
  | { kind: 'cancel' }
  | { kind: 'submit' }
  | { kind: 'edit'; step?: CaptureStep };

export type WhatsAppButton = { id: string; title: string };
export type WhatsAppListRow = { id: string; title: string; description?: string };

export type CaptureOutbound =
  | {
      channel: 'whatsapp' | 'web' | 'agent';
      kind: 'text';
      body: string;
    }
  | {
      channel: 'whatsapp' | 'web' | 'agent';
      kind: 'buttons';
      body: string;
      buttons: WhatsAppButton[];
    }
  | {
      channel: 'whatsapp' | 'web' | 'agent';
      kind: 'list';
      body: string;
      buttonLabel: string;
      rows: WhatsAppListRow[];
      page: number;
      hasMore: boolean;
    }
  | {
      channel: 'whatsapp' | 'web' | 'agent';
      kind: 'flows_stub';
      body: string;
      flowName: string;
      fields: string[];
    };

export type AdvanceCaptureResult = {
  session: CaptureSession;
  outbound: CaptureOutbound[];
  extracted: CaptureDraft | null;
  completed: boolean;
  cancelled: boolean;
};

export const emptyDraft = (): CaptureDraft => ({
  categorySlug: null,
  typeSlug: null,
  items: [],
  startDate: null,
  stateSlug: null,
  locationSlug: null,
  budgetMaxMinor: null,
  involvement: null,
});

export function createCaptureSession(id = `cap_${Date.now()}`): CaptureSession {
  return {
    id,
    step: 'category',
    draft: emptyDraft(),
    pendingServiceLoop: false,
    gaps: [],
    history: [],
    updatedAt: new Date().toISOString(),
    replyVersion: 1,
  };
}

/** Prefix interactive reply ids with reply version (Meta id max 256 chars). */
export function encodeReplyId(version: number, action: string): string {
  return `r${version}:${action}`;
}

export function stripReplyVersion(raw: string): { version: number | null; action: string } {
  const match = raw.match(/^r(\d+):(.+)$/);
  if (!match) {
    return { version: null, action: raw };
  }
  const version = Number(match[1]);
  return {
    version: Number.isFinite(version) ? version : null,
    action: match[2]!,
  };
}
