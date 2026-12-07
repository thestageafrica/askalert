import {
  buildCreateRequestRow,
  type CaptureSession,
} from '@askalert/conversation';
import { freePlanState } from './entitlement-gate';
import { WHATSAPP_OPTIN_WORDING_VERSION } from './types';
import type { CreatedRequest, IdentityRecord, WhatsAppStore } from './process-job';
import type { StatusEvent } from './types';

/** In-memory store for unit tests. */
export function createMemoryStore(options?: {
  pilotOverride?: boolean;
  logs?: Record<string, unknown>[];
  /** Plan snapshot for linked users. Guests (no userId) always get null. */
  planState?: import('@askalert/core').UserPlanState | null;
}): WhatsAppStore & {
  identities: Map<string, IdentityRecord>;
  messages: Map<string, unknown>;
  outbox: Map<string, unknown>;
  statuses: Map<string, StatusEvent>;
  consents: string[];
  states: Map<string, CaptureSession>;
  requests: CreatedRequest[];
  gaps: Array<{ term: string; identityId: string }>;
  humanControlled: Set<string>;
} {
  const identities = new Map<string, IdentityRecord>();
  const byPhone = new Map<string, string>();
  const messages = new Map<string, unknown>();
  const outbox = new Map<string, unknown>();
  const statuses = new Map<string, StatusEvent>();
  const consents: string[] = [];
  const states = new Map<string, CaptureSession>();
  const threads = new Map<string, string>();
  const humanControlled = new Set<string>();
  const rate = new Map<string, { count: number; notice: boolean }>();
  const requests: CreatedRequest[] = [];
  const gaps: Array<{ term: string; identityId: string }> = [];
  const logs = options?.logs ?? [];

  return {
    identities,
    messages,
    outbox,
    statuses,
    consents,
    states,
    requests,
    gaps,
    humanControlled,
    async lockIdentity() {
      /* no-op in memory */
    },
    async upsertIdentity(input) {
      const existingId = byPhone.get(input.phoneE164);
      if (existingId) {
        const current = identities.get(existingId)!;
        const next: IdentityRecord = {
          ...current,
          waProfileName: input.waProfileName ?? current.waProfileName,
          lastInboundAt: input.inboundAt,
        };
        identities.set(existingId, next);
        return { identity: next, created: false };
      }
      const id = `id_${identities.size + 1}`;
      const identity: IdentityRecord = {
        id,
        phoneE164: input.phoneE164,
        userId: null,
        optedInAt: null,
        optedOutAt: null,
        lastInboundAt: input.inboundAt,
        blocked: false,
        unreachable: false,
        pilotCaptureOverride: options?.pilotOverride ?? true,
        linkOutSentAt: null,
        waProfileName: input.waProfileName ?? null,
      };
      identities.set(id, identity);
      byPhone.set(input.phoneE164, id);
      return { identity, created: true };
    },
    async ensureBuyer() {
      return 'buyer_1';
    },
    async recordConsent(identityId) {
      consents.push(`${identityId}:${WHATSAPP_OPTIN_WORDING_VERSION}`);
      const identity = identities.get(identityId);
      if (identity && !identity.optedInAt) {
        identities.set(identityId, {
          ...identity,
          optedInAt: new Date().toISOString(),
        });
      }
    },
    async setOptOut(identityId, at) {
      const identity = identities.get(identityId);
      if (identity) {
        identities.set(identityId, { ...identity, optedOutAt: at });
      }
    },
    async setOptIn(identityId, at) {
      const identity = identities.get(identityId);
      if (identity) {
        identities.set(identityId, {
          ...identity,
          optedInAt: at,
          optedOutAt: null,
        });
      }
    },
    async findOrCreateThread(identityId) {
      const existing = threads.get(identityId);
      if (existing) {
        return { id: existing, humanControlled: humanControlled.has(existing) };
      }
      const id = `thread_${threads.size + 1}`;
      threads.set(identityId, id);
      return { id, humanControlled: false };
    },
    async setHumanControlled(threadId, controlled) {
      if (controlled) humanControlled.add(threadId);
      else humanControlled.delete(threadId);
    },
    async notifyHumanHandoff() {
      logs.push({ event: 'human_handoff' });
    },
    async insertInboundMessage(input) {
      if (messages.has(input.wamid)) {
        return { id: String((messages.get(input.wamid) as { id: string }).id), inserted: false };
      }
      const id = `msg_${messages.size + 1}`;
      messages.set(input.wamid, { id, ...input });
      return { id, inserted: true };
    },
    async updateMessageBody(messageId, body) {
      for (const [key, value] of messages) {
        const row = value as { id?: string; body?: string | null };
        if (row.id === messageId) {
          messages.set(key, { ...row, body });
        }
      }
    },
    async markThreadInbound() {
      /* desk fields are DB-only; memory store is a no-op */
    },
    async loadConversationState(threadId) {
      return { session: states.get(threadId) ?? null, schemaVersion: 1 };
    },
    async saveConversationState(input) {
      states.set(input.threadId, input.session);
    },
    async enqueueOutbox(input) {
      if (outbox.has(input.idempotencyKey)) {
        return { inserted: false };
      }
      outbox.set(input.idempotencyKey, input);
      return { inserted: true };
    },
    async createRequestFromCapture(input) {
      const row = buildCreateRequestRow({
        draft: input.draft,
        whatsappBuyerId: input.whatsappBuyerId,
        whatsappIdentityId: input.whatsappIdentityId,
        buyerUserId: input.buyerUserId,
      });
      if (!row) return { ok: false as const, code: 'incomplete_draft' };
      const created: CreatedRequest = {
        id: `req_${requests.length + 1}`,
        requestRef: row.requestRef,
        summary: row.needPayload.summary,
      };
      requests.push(created);
      return { ok: true as const, request: created };
    },
    async persistCatalogGaps(input) {
      for (const gap of input.gaps) {
        gaps.push({ term: gap.term, identityId: input.identityId });
      }
    },
    async recordStatusEvent(event) {
      const key = `${event.wamid}:${event.status}:${event.timestamp}`;
      if (statuses.has(key)) return { inserted: false };
      statuses.set(key, event);
      return { inserted: true };
    },
    async bumpInboundRate(identityId, limit) {
      const bucket = rate.get(identityId) ?? { count: 0, notice: false };
      bucket.count += 1;
      if (bucket.count > limit) {
        const noticeNeeded = !bucket.notice;
        bucket.notice = true;
        rate.set(identityId, bucket);
        return { allowed: false, noticeNeeded };
      }
      rate.set(identityId, bucket);
      return { allowed: true, noticeNeeded: false };
    },
    async markLinkOutSent(identityId, at) {
      const identity = identities.get(identityId);
      if (identity) {
        identities.set(identityId, { ...identity, linkOutSentAt: at });
      }
    },
    async loadPlanState(userId: string | null) {
      // Match production: unlinked WhatsApp numbers have no plan snapshot.
      if (!userId) return null;
      if (options?.planState !== undefined) return options.planState;
      return freePlanState();
    },
    async markWebhookProcessed() {
      /* no-op */
    },
    log(fields) {
      logs.push(fields);
    },
  };
}
