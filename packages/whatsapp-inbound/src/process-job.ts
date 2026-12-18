import {
  buildVendorAskTypePrompt,
  maskContactDetails,
  parseAssistSuggestionButtonReply,
  parseLeadActionButtonReply,
  parseLeadAskButtonReply,
  parseLeadPickButtonReply,
} from '@askalert/channels';
import { parseAskQuestionButtonReply, parseChooseButtonReply } from '@askalert/core';
import {
  advanceCapture,
  buildCreateRequestRow,
  confirmationMessage,
  formatDraftSummaryLines,
  isSessionStale,
  promptResumeOrRestart,
  constrainedOptionsForPrompt,
  normaliseTranscript,
  parseFreeTextRequest,
  startCapture,
  type CaptureOutbound,
  type CaptureSession,
} from '@askalert/conversation';
import {
  detectCommandKeyword,
  detectPhoneVerifyCode,
  helpBody,
  humanAckBody,
  menuBody,
  phoneVerifyReplyBody,
  type PhoneVerifyOutcome,
} from './keywords';
import {
  DEFAULT_FIRST_CONTACT_CONFIG,
  FIRST_CONTACT_BUTTONS,
  advanceVendorIntake,
  buildReturningMenuOutbound,
  buildWelcomeOutbound,
  detectReferralCode,
  detectStatusIntent,
  formatOpenRequestsStatus,
  interpolateTemplate,
  isSimpleGreeting,
  startVendorIntake,
  type FirstContactConfig,
  type IdentityState,
  type OpenRequestSummary,
  type VendorIntakeDraft,
} from './first-contact';
import { decideEntitlementGate } from './entitlement-gate';
import { handleBankButton, handleBankText, redactAccountNumbers, type BankInboundDeps } from './bank-inbound';
import { handleBookingButton, handleBookingText, handleQuoteButton, handleQuoteText, type BookingInboundDeps, type BookingReply } from './booking-inbound';
import { assertLogSafe } from './log-safe';
import { inboundEventToCapture } from './map-capture';
import { initialOutboxStatus } from './outbox-status';
import { parseWhatsAppWebhook } from './parse';
import { hashPhoneE164, normalizeWaIdToE164, phoneLogToken } from './phone';
import {
  parseFreeTextWithOptionalClaude,
  type ClaudeFreeTextClient,
} from './claude-freetext';
import type { InboundEvent, StatusEvent, WhatsAppInboundConfig } from './types';

export type IdentityRecord = {
  id: string;
  phoneE164: string;
  userId: string | null;
  optedInAt: string | null;
  optedOutAt: string | null;
  lastInboundAt: string | null;
  blocked: boolean;
  unreachable: boolean;
  pilotCaptureOverride: boolean;
  linkOutSentAt: string | null;
  waProfileName: string | null;
  identityState?: IdentityState;
  freeRequestsUsed?: number;
  referralCredits?: number;
  referralCodeAttributed?: string | null;
};

export type ThreadRecord = {
  id: string;
  humanControlled?: boolean;
  requestId?: string | null;
};

export type InboundMediaIngestInput = {
  messageId: string;
  threadId: string;
  identityId: string;
  userId: string | null;
  requestId: string | null;
  kind: 'image' | 'audio' | 'document' | 'video';
  graphMediaId: string;
  mimeHint?: string;
  sha256Hint?: string;
  pilotOverride: boolean;
};

export type InboundMediaIngestResult = {
  status: 'stored' | 'rejected' | 'failed' | 'expired' | 'rate_limited';
  transcript?: string;
  lowConfidence?: boolean;
  politeBody?: string;
};

export type InboundMediaHooks = {
  ingest: (input: InboundMediaIngestInput) => Promise<InboundMediaIngestResult>;
  linkPhotos?: (threadId: string, requestId: string) => Promise<void>;
};

export type CreatedRequest = {
  id: string;
  requestRef: string;
  summary: string;
};

export type WhatsAppStore = {
  lockIdentity: (identityId: string) => Promise<void>;
  unlockIdentity?: (identityId: string) => Promise<void>;
  upsertIdentity: (input: {
    phoneE164: string;
    phoneHash: string;
    waProfileName?: string;
    inboundAt: string;
  }) => Promise<{ identity: IdentityRecord; created: boolean }>;
  ensureBuyer: (identityId: string, displayName: string) => Promise<string>;
  recordConsent: (identityId: string) => Promise<void>;
  setOptOut: (identityId: string, at: string) => Promise<void>;
  setOptIn: (identityId: string, at: string) => Promise<void>;
  findOrCreateThread: (identityId: string) => Promise<ThreadRecord>;
  setHumanControlled?: (
    threadId: string,
    controlled: boolean,
    adminUserId?: string | null,
  ) => Promise<void>;
  notifyHumanHandoff?: (input: {
    threadId: string;
    identityId: string;
  }) => Promise<void>;
  completePhoneVerification?: (input: {
    senderPhoneE164: string;
    code: string;
    wamid: string;
    identityId: string;
    acceptSenderNumber?: boolean;
  }) => Promise<{
    outcome: PhoneVerifyOutcome;
    senderAvailable?: boolean;
    mergedRequests?: number;
    vendorLinked?: boolean;
  }>;
  loadFirstContactConfig?: () => Promise<FirstContactConfig>;
  updateIdentityState?: (identityId: string, state: IdentityState) => Promise<void>;
  recordReferralAttribution?: (
    identityId: string,
    code: string,
    at: string,
  ) => Promise<void>;
  incrementFreeRequestsUsed?: (identityId: string) => Promise<void>;
  createClaimToken?: (input: {
    identityId: string;
    purpose: 'buyer_claim' | 'vendor_onboarding';
    vendorDraftId?: string | null;
  }) => Promise<{ id: string; token: string; expiresAt: string } | null>;
  loadVendorIntakeDraft?: (identityId: string) => Promise<VendorIntakeDraft | null>;
  saveVendorIntakeDraft?: (
    identityId: string,
    phoneE164: string,
    draft: VendorIntakeDraft,
  ) => Promise<VendorIntakeDraft>;
  listOpenRequestsForIdentity?: (input: {
    identityId: string;
    userId: string | null;
  }) => Promise<OpenRequestSummary[]>;
  /** Prompt 87: WhatsApp Choose N → same accept path as in-app. */
  acceptQuoteChoice?: (input: {
    requestId: string;
    choice: number;
    buyerUserId: string;
  }) => Promise<{ ok: true; bookingId?: string | null } | { ok: false; error: string }>;
  /** Prompt 134: booking buttons and the typed answers to the questions they ask. */
  booking?: Omit<BookingInboundDeps, 'getPending' | 'setPending' | 'clearPending'>;
  /** The vendor's payout account on WhatsApp (Yes / No on the name). */
  bank?: Omit<BankInboundDeps, 'getPending' | 'setPending' | 'clearPending'>;
  /** Prompt 101: pending Ask / lead-pick state on the identity. */
  getPendingAction?: (identityId: string) => Promise<{
    kind: string;
    payload: Record<string, unknown>;
  } | null>;
  setPendingAction?: (
    identityId: string,
    kind: string,
    payload: Record<string, unknown>,
  ) => Promise<void>;
  clearPendingAction?: (identityId: string) => Promise<void>;
  /** A typed reply in a buyer and vendor chat: the database finds the chat, checks the side and sends it. */
  relayReply?: (input: {
    identityId: string;
    body: string;
    contextWamid?: string | null;
    conversationId?: string | null;
  }) => Promise<RelayReplyResult>;
  /** The Decline button of a new-lead alert. */
  declineLead?: (input: { identityId: string; leadId: string }) => Promise<{ status: 'declined' | 'closed' | 'failed' }>;
  /** Would the chat refuse this text? Asked before an unsent text is parked for the lead pick. */
  isRelayRefused?: (body: string) => Promise<boolean>;
  /** Prompt 101: ensure buyer_vendor + send. The body is as typed: the database judges it, then masks it. */
  relayAskMessage?: (input: {
    requestId: string;
    vendorProfileId: string;
    body: string;
    senderRole: 'buyer' | 'vendor';
  }) => Promise<
    | { ok: true; conversationId: string; filtered?: boolean }
    | { ok: false; error: string; message?: string }
  >;
  resolveQuoteVendor?: (input: {
    requestId: string;
    quoteId: string;
  }) => Promise<{ vendorProfileId: string } | null>;
  resolveLeadContext?: (input: {
    leadId?: string | null;
    identityId: string;
  }) => Promise<{
    leadId: string;
    requestId: string;
    vendorProfileId: string;
  } | null>;
  listOpenVendorLeads?: (identityId: string) => Promise<
    Array<{ leadId: string; requestId: string; label: string }>
  >;
  routeVendorInbound?: (input: {
    identityId: string;
    body: string;
    leadId?: string | null;
    requestId?: string | null;
  }) => Promise<{
    status: 'attached' | 'ambiguous' | 'unrouted';
    conversationId?: string;
    /** The chat refused the text: nothing reached the buyer. */
    refused?: boolean;
    filtered?: boolean;
    options?: Array<{ lead_id: string; label?: string; lead_ref?: string }>;
    prompt?: string;
    reason?: string;
  }>;
  /** Prompt 102: Assist suggestion Send / Edit / Skip. */
  resolveAssistSuggestion?: (input: {
    suggestionId: string;
    action: 'send' | 'edit' | 'skip';
    editedBody?: string | null;
    skipReason?: string | null;
  }) => Promise<
    | { ok: true; sent?: boolean; body?: string }
    | { ok: false; error: string; message?: string }
  >;
  recordUsageEvent?: (input: {
    identityId: string;
    threadId: string;
    messageKind: string;
  }) => Promise<void>;
  insertInboundMessage: (input: {
    threadId: string;
    wamid: string;
    kind: string;
    body: string | null;
    mediaRef: Record<string, unknown> | null;
    metaTimestamp: string;
    filtered: boolean;
  }) => Promise<{ id: string; inserted: boolean }>;
  updateMessageBody?: (messageId: string, body: string) => Promise<void>;
  /** Marks an inbound message as sent in vendor mode, so it stays out of the buyer's chat. */
  markInboundVendorMode?: (wamid: string) => Promise<void>;
  markThreadInbound?: (input: {
    threadId: string;
    inboundAt: string;
    humanControlled: boolean;
  }) => Promise<void>;
  loadConversationState: (threadId: string) => Promise<{
    session: CaptureSession | null;
    schemaVersion: number;
  }>;
  saveConversationState: (input: {
    threadId: string;
    session: CaptureSession;
    draft: CaptureSession['draft'] | null;
    schemaVersion: number;
    expiresAt: string;
  }) => Promise<void>;
  enqueueOutbox: (input: {
    identityId: string;
    threadId: string;
    idempotencyKey: string;
    payload: Record<string, unknown>;
    status: 'queued' | 'shadow' | 'skipped';
  }) => Promise<{ inserted: boolean }>;
  createRequestFromCapture?: (input: {
    draft: CaptureSession['draft'];
    whatsappBuyerId: string;
    whatsappIdentityId: string;
    buyerUserId: string | null;
    threadId: string;
  }) => Promise<
    | { ok: true; needsClarification?: boolean; request: CreatedRequest }
    | { ok: false; code: string }
  >;
  persistCatalogGaps?: (input: {
    gaps: CaptureSession['gaps'];
    identityId: string;
  }) => Promise<void>;
  recordStatusEvent: (event: StatusEvent) => Promise<{ inserted: boolean }>;
  bumpInboundRate: (
    identityId: string,
    limit: number,
  ) => Promise<{ allowed: boolean; noticeNeeded: boolean }>;
  markLinkOutSent: (identityId: string, at: string) => Promise<void>;
  loadPlanState: (userId: string | null) => Promise<import('@askalert/core').UserPlanState | null>;
  markWebhookProcessed: (eventIds: string[], errorCode?: string) => Promise<void>;
  log: (fields: Record<string, unknown>) => void;
};

export type ProcessJobInput = {
  config: WhatsAppInboundConfig;
  payload: unknown;
  eventIds: string[];
  store: WhatsAppStore;
  claude?: ClaudeFreeTextClient | null;
  media?: InboundMediaHooks | null;
};

export type ProcessJobResult = {
  ok: boolean;
  errorCode?: string;
  inboundProcessed: number;
  statusesProcessed: number;
  outboxWritten: number;
  deadLetter?: boolean;
};

function outboundToPayload(outbound: CaptureOutbound): Record<string, unknown> {
  return { ...outbound };
}

function rateNoticeBody(): string {
  return 'You are sending messages too quickly. Please wait a moment, then try again.';
}

function optOutAck(): string {
  return 'You are unsubscribed from AskAlert WhatsApp messages. Reply START to opt back in.';
}

function optInAck(): string {
  return 'Welcome back. You can message AskAlert on WhatsApp again.';
}

async function writeOutbox(
  store: WhatsAppStore,
  config: WhatsAppInboundConfig,
  identity: IdentityRecord,
  threadId: string,
  idempotencyKey: string,
  body: string,
  extra?: Record<string, unknown>,
): Promise<boolean> {
  const status = initialOutboxStatus(config, identity.phoneE164);
  const result = await store.enqueueOutbox({
    identityId: identity.id,
    threadId,
    idempotencyKey,
    payload: {
      channel: 'whatsapp',
      kind: 'text',
      body,
      ...extra,
    },
    status,
  });
  if (result.inserted && store.recordUsageEvent) {
    await store.recordUsageEvent({
      identityId: identity.id,
      threadId,
      messageKind: String(extra?.kind ?? 'text'),
    });
  }
  return result.inserted;
}

async function enqueueOutboundList(
  store: WhatsAppStore,
  config: WhatsAppInboundConfig,
  identity: IdentityRecord,
  threadId: string,
  wamid: string,
  outbound: CaptureOutbound[],
): Promise<number> {
  let written = 0;
  for (const [index, item] of outbound.entries()) {
    const res = await store.enqueueOutbox({
      identityId: identity.id,
      threadId,
      idempotencyKey: `capture:${wamid}:${index}`,
      payload: outboundToPayload(item),
      status: initialOutboxStatus(config, identity.phoneE164),
    });
    if (res.inserted) {
      written += 1;
      if (store.recordUsageEvent) {
        await store.recordUsageEvent({
          identityId: identity.id,
          threadId,
          messageKind: item.kind,
        });
      }
    }
  }
  return written;
}

function isDownloadableKind(
  kind: string,
): kind is 'image' | 'audio' | 'document' | 'video' {
  return kind === 'image' || kind === 'audio' || kind === 'document' || kind === 'video';
}

type RelayReplyResult = {
  /** 'lead': a swipe-reply to a new-lead alert whose chat is not open yet. */
  status: 'sent' | 'refused' | 'failed' | 'closed' | 'none' | 'lead';
  leadId?: string;
  role?: 'buyer' | 'vendor';
  filtered?: boolean;
  isVendor?: boolean;
};

const RELAY_BUTTON = /^relay:reply:([0-9a-f-]{36})$/i;

const VENDOR_NOT_SENT_COPY =
  'I did not send that to anyone. Tap Reply on a buyer message, or Quote or Ask on a lead. To request a service yourself, send menu.';

const relayResultReply = (result: RelayReplyResult): string => {
  if (result.status === 'refused') return MESSAGE_REFUSED_COPY;
  if (result.status === 'closed') return 'That chat is no longer open.';
  if (result.status === 'failed') return 'Could not send that. Try again in the app.';
  const to = result.role === 'vendor' ? 'buyer' : 'vendor';
  return result.filtered ? `Sent to the ${to}. We hid contact details.` : `Sent to the ${to}.`;
};

/** What a sender reads when the chat refuses a message. The web app says the same. */
const MESSAGE_REFUSED_COPY = "This message can't be sent. Please keep payments and contact details inside AskAlert.";

const relayFailureReply = (relayed: { error: string; message?: string }, fallback: string): string =>
  relayed.error === 'moderator_blocked' ? MESSAGE_REFUSED_COPY : (relayed.message ?? fallback);

async function processInboundEvent(
  event: InboundEvent,
  config: WhatsAppInboundConfig,
  baseStore: WhatsAppStore,
  claude?: ClaudeFreeTextClient | null,
  media?: InboundMediaHooks | null,
): Promise<{ outbox: number; retry?: boolean; errorCode?: string }> {
  // One number can be a buyer and a vendor. Once this message is handled as a vendor's, the message and
  // every reply to it are tagged, so the buyer's in-app chat never shows them.
  let vendorMode = false;
  const enterVendorMode = async (): Promise<void> => {
    if (vendorMode) return;
    vendorMode = true;
    await baseStore.markInboundVendorMode?.(event.wamid);
  };
  const store: WhatsAppStore = {
    ...baseStore,
    enqueueOutbox: (input) =>
      baseStore.enqueueOutbox(
        vendorMode ? { ...input, payload: { ...input.payload, party_mode: 'vendor' } } : input,
      ),
  };
  const phoneE164 = normalizeWaIdToE164(event.waId);
  if (!phoneE164) {
    store.log(assertLogSafe({ event: 'skip_bad_wa_id', wamid: event.wamid }));
    return { outbox: 0 };
  }

  const phoneHash = await hashPhoneE164(phoneE164, config.phoneHashSecret);
  const inboundAt = new Date(event.timestamp * 1000).toISOString();

  const { identity, created } = await store.upsertIdentity({
    phoneE164,
    phoneHash,
    waProfileName: event.profileName,
    inboundAt,
  });

  await store.lockIdentity(identity.id);
  try {
    const buyerId = await store.ensureBuyer(identity.id, event.profileName ?? '');

    if (created || !identity.optedInAt) {
      await store.recordConsent(identity.id);
    }

    const rate = await store.bumpInboundRate(identity.id, config.inboundRatePerMinute);
    const thread = await store.findOrCreateThread(identity.id);

    let outbox = 0;

    if (!rate.allowed) {
      if (rate.noticeNeeded) {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `rate:${identity.id}:${inboundAt.slice(0, 16)}`,
          rateNoticeBody(),
        );
        if (inserted) outbox += 1;
      }
      store.log(
        assertLogSafe({
          event: 'rate_limited',
          identity: phoneLogToken(phoneE164),
          wamid: event.wamid,
        }),
      );
      return { outbox };
    }

    const rawBody =
      event.text ??
      (event.kind === 'unsupported'
        ? '[unsupported]'
        : event.kind === 'audio'
          ? '[voice note]'
          : null);

    let storedBody = rawBody;
    let filtered = false;
    if (storedBody) {
      const masked = maskContactDetails(storedBody);
      // An account number is never saved, whatever the message was about.
      const noNumbers = redactAccountNumbers(masked.text);
      storedBody = noNumbers.text;
      filtered = masked.masked || noNumbers.redacted;
    }

    const mediaRef = event.mediaRef
      ? { ...event.mediaRef }
      : event.location
        ? { location: event.location }
        : null;

    const messageInsert = await store.insertInboundMessage({
      threadId: thread.id,
      wamid: event.wamid,
      kind: event.kind,
      body: storedBody,
      mediaRef,
      metaTimestamp: inboundAt,
      filtered,
    });

    if (!messageInsert.inserted) {
      store.log(assertLogSafe({ event: 'duplicate_wamid', wamid: event.wamid }));
      if (
        config.mediaDownload &&
        media &&
        event.kind === 'audio' &&
        event.mediaRef?.id
      ) {
        try {
          await media.ingest({
            messageId: messageInsert.id,
            threadId: thread.id,
            identityId: identity.id,
            userId: identity.userId,
            requestId: thread.requestId ?? null,
            kind: 'audio',
            graphMediaId: event.mediaRef.id,
            mimeHint: event.mediaRef.mimeType,
            sha256Hint: event.mediaRef.sha256,
            pilotOverride: config.pilotCaptureOverride || identity.pilotCaptureOverride,
          });
        } catch (err) {
          const code = err instanceof Error ? err.message : 'failed';
          if (code === 'stt_retry') {
            return { outbox: 0, retry: true, errorCode: 'stt_upstream' };
          }
        }
      }
      return { outbox: 0 };
    }

    if (store.markThreadInbound) {
      await store.markThreadInbound({
        threadId: thread.id,
        inboundAt,
        humanControlled: Boolean(thread.humanControlled),
      });
    }

    let captureEvent: InboundEvent = event;
    let skipCaptureForMedia = false;
    let voiceConfirm: string | null = null;

    if (
      config.mediaDownload &&
      media &&
      isDownloadableKind(event.kind) &&
      event.mediaRef?.id
    ) {
      try {
        const outcome = await media.ingest({
          messageId: messageInsert.id,
          threadId: thread.id,
          identityId: identity.id,
          userId: identity.userId,
          requestId: thread.requestId ?? null,
          kind: event.kind,
          graphMediaId: event.mediaRef.id,
          mimeHint: event.mediaRef.mimeType,
          sha256Hint: event.mediaRef.sha256,
          pilotOverride: config.pilotCaptureOverride || identity.pilotCaptureOverride,
        });
        if (outcome.status !== 'stored') {
          skipCaptureForMedia = true;
          if (outcome.politeBody) {
            const inserted = await writeOutbox(
              store,
              config,
              identity,
              thread.id,
              `media-polite:${event.wamid}`,
              outcome.politeBody,
            );
            if (inserted) outbox += 1;
          }
        } else if (outcome.transcript) {
          const masked = maskContactDetails(outcome.transcript);
          let spoken = masked.text;
          const parsed = parseFreeTextRequest(spoken);
          if ((outcome.lowConfidence || parsed.confidence !== 'high') && claude) {
            const normalised = await normaliseTranscript(
              spoken,
              constrainedOptionsForPrompt(),
              claude,
            );
            spoken = maskContactDetails(normalised.text).text;
          }
          captureEvent = { ...event, text: spoken };
          if (store.updateMessageBody) {
            await store.updateMessageBody(messageInsert.id, spoken);
          }
          if (outcome.lowConfidence) {
            skipCaptureForMedia = true;
            voiceConfirm =
              outcome.politeBody ??
              'Low quality, please confirm the service, quantity, date and location.';
          } else if (event.kind === 'audio') {
            voiceConfirm =
              'I transcribed your voice note. Please confirm the service, quantity, date and location.';
          }
        }
      } catch (err) {
        const code = err instanceof Error ? err.message : 'failed';
        store.log(
          assertLogSafe({
            event: 'media_ingest_failed',
            wamid: event.wamid,
            code: code === 'stt_retry' ? 'stt_retry' : 'failed',
          }),
        );
        if (code === 'stt_retry') {
          return { outbox, retry: true, errorCode: 'stt_upstream' };
        }
      }
    }

    const keyword = detectCommandKeyword(event.text);
    if (keyword === 'stop') {
      await store.setOptOut(identity.id, inboundAt);
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `optout:${event.wamid}`,
        optOutAck(),
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    if (keyword === 'start') {
      await store.setOptIn(identity.id, inboundAt);
      if (store.setHumanControlled) {
        await store.setHumanControlled(thread.id, false);
      }
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `optin:${event.wamid}`,
        optInAck(),
      );
      if (inserted) outbox += 1;
      return { outbox };
    }

    if (identity.blocked) {
      store.log(assertLogSafe({ event: 'blocked_identity', identity: phoneLogToken(phoneE164) }));
      return { outbox };
    }

    const verifyCode = detectPhoneVerifyCode(event.text);
    if (verifyCode && store.completePhoneVerification) {
      const result = await store.completePhoneVerification({
        senderPhoneE164: phoneE164,
        code: verifyCode,
        wamid: event.wamid,
        identityId: identity.id,
      });
      store.log(
        assertLogSafe({
          event: 'phone_verify_result',
          wamid: event.wamid,
          outcome: result.outcome,
        }),
      );
      if (result.outcome !== 'already_processed') {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `verify:${event.wamid}`,
          phoneVerifyReplyBody(result.outcome, {
            senderAvailable: result.senderAvailable,
            mergedRequests: result.mergedRequests,
          }),
        );
        if (inserted) outbox += 1;
      }
      return { outbox };
    }

    if (keyword === 'help') {
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `help:${event.wamid}`,
        helpBody(),
      );
      if (inserted) outbox += 1;
      return { outbox };
    }

    // Vendor payout account on WhatsApp: "add bank", the bank and number, then Yes or No on the name.
    if (store.bank && identity.userId && store.getPendingAction && store.setPendingAction && store.clearPendingAction) {
      const bankDeps: BankInboundDeps = {
        ...store.bank,
        getPending: store.getPendingAction,
        setPending: store.setPendingAction,
        clearPending: store.clearPendingAction,
      };
      const typedBank = (captureEvent.text ?? event.text ?? '').trim();
      const bankReplies = event.replyId
        ? await handleBankButton(bankDeps, { userId: identity.userId, identityId: identity.id, replyId: event.replyId })
        : typedBank
          ? await handleBankText(bankDeps, { userId: identity.userId, identityId: identity.id, text: typedBank })
          : null;
      if (bankReplies) {
        for (const [index, reply] of bankReplies.entries()) {
          const key = `bank:${event.wamid}:${index}`;
          if (reply.kind === 'text') {
            if (await writeOutbox(store, config, identity, thread.id, key, reply.body)) outbox += 1;
          } else if (reply.kind === 'list') {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: 'whatsapp', kind: 'list', body: reply.body, buttonLabel: reply.buttonLabel, rows: reply.rows },
              status: initialOutboxStatus(config, identity.phoneE164),
            });
            if (inserted.inserted) outbox += 1;
          } else if (reply.kind === 'buttons') {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: 'whatsapp', kind: 'buttons', body: reply.body, buttons: reply.buttons },
              status: initialOutboxStatus(config, identity.phoneE164),
            });
            if (inserted.inserted) outbox += 1;
          }
        }
        store.log(assertLogSafe({ event: 'bank_inbound', wamid: event.wamid, replies: bankReplies.length }));
        return { outbox };
      }
    }

    // Prompt 134: booking buttons (signed tokens) and the answer to a question a button asked.
    if (store.booking && identity.userId && store.getPendingAction && store.setPendingAction && store.clearPendingAction) {
      const deps: BookingInboundDeps = {
        ...store.booking,
        getPending: store.getPendingAction,
        setPending: store.setPendingAction,
        clearPending: store.clearPendingAction,
      };
      const typed = (captureEvent.text ?? event.text ?? '').trim();
      let replies: BookingReply[] | null = null;
      if (event.replyId) {
        replies =
          (await handleQuoteButton(deps, { userId: identity.userId, identityId: identity.id, replyId: event.replyId })) ??
          (await handleBookingButton(deps, { userId: identity.userId, identityId: identity.id, replyId: event.replyId }));
      } else if (typed) {
        replies =
          (await handleQuoteText(deps, { userId: identity.userId, identityId: identity.id, text: typed, wamid: event.wamid })) ??
          (await handleBookingText(deps, { userId: identity.userId, identityId: identity.id, text: typed, wamid: event.wamid }));
      }
      if (replies) {
        for (const [index, reply] of replies.entries()) {
          const key = `booking:${event.wamid}:${index}`;
          if (reply.kind === 'text') {
            if (await writeOutbox(store, config, identity, thread.id, key, reply.body)) outbox += 1;
          } else if (reply.kind === 'buttons') {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: 'whatsapp', kind: 'buttons', body: reply.body, buttons: reply.buttons },
              status: initialOutboxStatus(config, identity.phoneE164),
            });
            if (inserted.inserted) outbox += 1;
          } else {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: 'whatsapp', kind: 'cta_url', body: reply.body, displayText: reply.displayText, url: reply.url },
              status: initialOutboxStatus(config, identity.phoneE164),
            });
            if (inserted.inserted) outbox += 1;
          }
        }
        store.log(assertLogSafe({ event: 'booking_inbound', wamid: event.wamid, replies: replies.length }));
        return { outbox };
      }
    }

    // Prompt 87: Choose 1 / Choose 2 / Choose 3 on a shortlist card.
    const choose = event.replyId ? parseChooseButtonReply(event.replyId) : null;
    if (choose) {
      if (!identity.userId || !store.acceptQuoteChoice) {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `choose-link:${event.wamid}`,
          'Link your account in the app to accept a quote from WhatsApp, or open the compare page.',
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
      const result = await store.acceptQuoteChoice({
        requestId: choose.requestId,
        choice: choose.choice,
        buyerUserId: identity.userId,
      });
      const body = result.ok
        ? 'Done — that quote is booked. Open the app to finish payment.'
        : 'That option is no longer available. Open the app to compare the others.';
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `choose:${event.wamid}`,
        body,
      );
      if (inserted) outbox += 1;
      store.log(
        assertLogSafe({
          event: 'buyer_choose_quote',
          requestId: choose.requestId,
          choice: choose.choice,
          ok: result.ok,
        }),
      );
      return { outbox };
    }

    // Prompt 102: Assist suggestion Send / Edit / Skip.
    const assistBtn = event.replyId
      ? parseAssistSuggestionButtonReply(event.replyId)
      : null;
    if (assistBtn) {
      if (assistBtn.action === 'edit' && store.setPendingAction) {
        await store.setPendingAction(identity.id, 'assist_edit_prompt', {
          suggestionId: assistBtn.suggestionId,
        });
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `assist-edit:${event.wamid}`,
          'Type the reply you want to send. We will show it as AskAlert assistant.',
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
      if (store.resolveAssistSuggestion) {
        const resolved = await store.resolveAssistSuggestion({
          suggestionId: assistBtn.suggestionId,
          action: assistBtn.action,
          skipReason: assistBtn.action === 'skip' ? 'Skipped on WhatsApp' : null,
        });
        const body = resolved.ok
          ? assistBtn.action === 'skip'
            ? 'Skipped — nothing was sent to the vendor.'
            : 'Sent as AskAlert assistant.'
          : resolved.message ?? resolved.error ?? 'Could not update that draft.';
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `assist:${assistBtn.action}:${event.wamid}`,
          body,
        );
        if (inserted) outbox += 1;
        store.log(
          assertLogSafe({
            event: 'assist_suggestion_resolve',
            action: assistBtn.action,
            suggestionId: assistBtn.suggestionId,
            ok: resolved.ok,
          }),
        );
        return { outbox };
      }
    }

    // Prompt 101: buyer Ask on a quote card → type question → hub relay.
    const ask = event.replyId ? parseAskQuestionButtonReply(event.replyId) : null;
    if (ask) {
      const vendor = store.resolveQuoteVendor
        ? await store.resolveQuoteVendor({
            requestId: ask.requestId,
            quoteId: ask.quoteId,
          })
        : null;
      if (!vendor || !store.setPendingAction) {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `ask:${event.wamid}`,
          'Open the app chat to ask this vendor.',
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
      await store.setPendingAction(identity.id, 'buyer_ask_prompt', {
        requestId: ask.requestId,
        quoteId: ask.quoteId,
        vendorProfileId: vendor.vendorProfileId,
      });
      store.log(
        assertLogSafe({
          event: 'buyer_ask_question_prompt',
          requestId: ask.requestId,
          quoteId: ask.quoteId,
        }),
      );
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `ask:${event.wamid}`,
        buildVendorAskTypePrompt(),
      );
      if (inserted) outbox += 1;
      return { outbox };
    }

    // The Reply button on a relayed message.
    const replyTo = event.replyId ? RELAY_BUTTON.exec(event.replyId) : null;
    if (replyTo?.[1] && store.setPendingAction && store.relayReply) {
      await store.setPendingAction(identity.id, 'relay_reply', { conversationId: replyTo[1] });
      if (await writeOutbox(store, config, identity, thread.id, `relay-reply:${event.wamid}`, 'Type your reply. No phone numbers or payment details.')) outbox += 1;
      return { outbox };
    }

    // Lead alert: Decline.
    const leadAction = event.replyId ? parseLeadActionButtonReply(event.replyId) : null;
    if (leadAction?.action === 'decline' && leadAction.leadId && store.declineLead) {
      await enterVendorMode();
      const { status } = await store.declineLead({ identityId: identity.id, leadId: leadAction.leadId });
      const body =
        status === 'declined'
          ? 'Declined. We will not ask you about this request again.'
          : status === 'closed'
            ? 'That request is no longer open.'
            : 'Could not decline it. Try again in the app.';
      if (await writeOutbox(store, config, identity, thread.id, `lead-decline:${event.wamid}`, body)) outbox += 1;
      return { outbox };
    }

    // Prompt 101: vendor lead Ask button.
    const leadAsk = event.replyId ? parseLeadAskButtonReply(event.replyId) : null;
    if (leadAsk && store.setPendingAction) {
      await enterVendorMode();
      const lead = store.resolveLeadContext
        ? await store.resolveLeadContext({
            leadId: leadAsk.leadId,
            identityId: identity.id,
          })
        : null;
      await store.setPendingAction(identity.id, 'vendor_ask_prompt', {
        leadId: lead?.leadId ?? leadAsk.leadId,
        requestId: lead?.requestId ?? null,
        vendorProfileId: lead?.vendorProfileId ?? null,
      });
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `lead-ask:${event.wamid}`,
        buildVendorAskTypePrompt(),
      );
      if (inserted) outbox += 1;
      store.log(
        assertLogSafe({
          event: 'vendor_lead_ask_prompt',
          leadId: lead?.leadId ?? leadAsk.leadId,
        }),
      );
      return { outbox };
    }

    // Prompt 101: ambiguity pick for vendor free text.
    const leadPick = event.replyId ? parseLeadPickButtonReply(event.replyId) : null;
    if (leadPick) {
      await enterVendorMode();
      const lead = store.resolveLeadContext
        ? await store.resolveLeadContext({
            leadId: leadPick.leadId,
            identityId: identity.id,
          })
        : null;
      if (lead) {
        const prior =
          store.getPendingAction != null
            ? await store.getPendingAction(identity.id)
            : null;
        const pendingBody =
          prior?.kind === 'vendor_lead_pick' && typeof prior.payload.pendingBody === 'string'
            ? prior.payload.pendingBody
            : null;
        if (pendingBody && store.relayAskMessage && store.clearPendingAction) {
          const relayed = await store.relayAskMessage({
            requestId: lead.requestId,
            vendorProfileId: lead.vendorProfileId,
            body: pendingBody,
            senderRole: 'vendor',
          });
          await store.clearPendingAction(identity.id);
          const body = relayed.ok
            ? relayed.filtered || maskContactDetails(pendingBody).masked
              ? 'Sent — we hid contact details. The buyer will see your question.'
              : 'Question sent to the buyer.'
            : relayFailureReply(relayed, 'Could not send. Try again in the app.');
          const inserted = await writeOutbox(
            store,
            config,
            identity,
            thread.id,
            `lead-pick-send:${event.wamid}`,
            body,
          );
          if (inserted) outbox += 1;
          return { outbox };
        }
        if (store.setPendingAction) {
          await store.setPendingAction(identity.id, 'vendor_ask_prompt', {
            leadId: lead.leadId,
            requestId: lead.requestId,
            vendorProfileId: lead.vendorProfileId,
          });
          const inserted = await writeOutbox(
            store,
            config,
            identity,
            thread.id,
            `lead-pick:${event.wamid}`,
            buildVendorAskTypePrompt(),
          );
          if (inserted) outbox += 1;
          return { outbox };
        }
      }
    }

    // Prompt 101: continue pending Ask / relay next free-text message.
    // Prompt 102: Assist edit free-text → resolve suggestion with edited body.
    const inboundText = (event.text ?? '').trim();
    const pending =
      store.getPendingAction && inboundText
        ? await store.getPendingAction(identity.id)
        : null;
    if (pending?.kind === 'assist_edit_prompt' && store.resolveAssistSuggestion && store.clearPendingAction) {
      const suggestionId = String(pending.payload.suggestionId ?? '');
      if (suggestionId) {
        const resolved = await store.resolveAssistSuggestion({
          suggestionId,
          action: 'edit',
          editedBody: inboundText,
        });
        await store.clearPendingAction(identity.id);
        const body = resolved.ok
          ? 'Sent your edited reply as AskAlert assistant.'
          : resolved.message ?? resolved.error ?? 'Could not send that edit.';
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `assist-edit-send:${event.wamid}`,
          body,
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
    }
    if (pending?.kind === 'relay_reply' && store.relayReply && store.clearPendingAction) {
      const result = await store.relayReply({
        identityId: identity.id,
        body: inboundText,
        conversationId: String(pending.payload.conversationId ?? ''),
      });
      await store.clearPendingAction(identity.id);
      if (result.role === 'vendor') await enterVendorMode();
      if (await writeOutbox(store, config, identity, thread.id, `relay-reply-send:${event.wamid}`, relayResultReply(result))) outbox += 1;
      return { outbox };
    }
    if (pending && store.relayAskMessage && store.clearPendingAction) {
      const masked = maskContactDetails(inboundText);
      if (pending.kind === 'buyer_ask_prompt') {
        const requestId = String(pending.payload.requestId ?? '');
        const vendorProfileId = String(pending.payload.vendorProfileId ?? '');
        if (requestId && vendorProfileId) {
          const relayed = await store.relayAskMessage({
            requestId,
            vendorProfileId,
            body: inboundText,
            senderRole: 'buyer',
          });
          await store.clearPendingAction(identity.id);
          const body = relayed.ok
            ? relayed.filtered || masked.masked
              ? 'Sent — we hid contact details. The vendor will reply in chat.'
              : 'Sent to the vendor. You will see the reply here or in the app.'
            : relayFailureReply(relayed, 'Could not send that question. Try again in the app.');
          const inserted = await writeOutbox(
            store,
            config,
            identity,
            thread.id,
            `buyer-ask-send:${event.wamid}`,
            body,
          );
          if (inserted) outbox += 1;
          return { outbox };
        }
      }
      if (pending.kind === 'vendor_ask_prompt') {
        await enterVendorMode();
        const requestId = pending.payload.requestId
          ? String(pending.payload.requestId)
          : null;
        const vendorProfileId = pending.payload.vendorProfileId
          ? String(pending.payload.vendorProfileId)
          : null;
        if (requestId && vendorProfileId) {
          const relayed = await store.relayAskMessage({
            requestId,
            vendorProfileId,
            body: inboundText,
            senderRole: 'vendor',
          });
          await store.clearPendingAction(identity.id);
          const body = relayed.ok
            ? relayed.filtered || masked.masked
              ? 'Sent — we hid contact details. The buyer will see your question.'
              : `Question sent to the buyer. Their answer will show here and in the app: ${config.siteUrl.replace(/\/$/, '')}/vendor/chat/`
            : relayFailureReply(relayed, 'Could not send. Try again in the app.');
          const inserted = await writeOutbox(
            store,
            config,
            identity,
            thread.id,
            `vendor-ask-send:${event.wamid}`,
            body,
          );
          if (inserted) outbox += 1;
          return { outbox };
        }
        // Missing lead context — ask which lead.
        if (store.listOpenVendorLeads) {
          const leads = await store.listOpenVendorLeads(identity.id);
          if (leads.length > 1) {
            if (await store.isRelayRefused?.(inboundText)) {
              await store.clearPendingAction(identity.id);
              if (await writeOutbox(store, config, identity, thread.id, `vendor-ask-refused:${event.wamid}`, MESSAGE_REFUSED_COPY)) outbox += 1;
              return { outbox };
            }
            await store.setPendingAction?.(identity.id, 'vendor_lead_pick', {
              pendingBody: redactAccountNumbers(masked.text).text,
            });
            const buttons = leads.slice(0, 3).map((lead, index) => ({
              id: `lead:pick:${lead.leadId}`,
              title: lead.label.slice(0, 20) || `Lead ${index + 1}`,
            }));
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: `lead-ambig:${event.wamid}`,
              payload: {
                channel: 'whatsapp',
                kind: 'interactive_buttons',
                body: 'Which lead is this about?',
                buttons,
              },
              status: initialOutboxStatus(config, identity.phoneE164),
            });
            if (inserted.inserted) outbox += 1;
            return { outbox };
          }
        }
      }
      if (pending.kind === 'vendor_lead_pick' && leadPick) {
        // Handled above via reply id.
      }
    }

    // Prompt 78: detect referral attribution (e.g. "PLUG ABC123") on first messages.
    const detectedReferral = detectReferralCode(event.text);
    if (
      detectedReferral &&
      !identity.referralCodeAttributed &&
      store.recordReferralAttribution
    ) {
      await store.recordReferralAttribution(identity.id, detectedReferral, inboundAt);
      identity.referralCodeAttributed = detectedReferral;
    }

    if (keyword === 'human' || event.replyId === FIRST_CONTACT_BUTTONS.HUMAN) {
      if (store.setHumanControlled) {
        await store.setHumanControlled(thread.id, true);
      }
      if (store.notifyHumanHandoff) {
        await store.notifyHumanHandoff({ threadId: thread.id, identityId: identity.id });
      }
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `human:${event.wamid}`,
        humanAckBody(),
      );
      if (inserted) outbox += 1;
      return { outbox };
    }

    if (thread.humanControlled) {
      store.log(assertLogSafe({ event: 'human_controlled_skip', threadId: thread.id }));
      return { outbox };
    }

    // A typed reply to an open buyer and vendor chat, before anything else can take it (an unfinished request draft).
    let vendorText = false;
    if (store.relayReply && inboundText && !event.replyId && !keyword && identity.identityState !== 'vendor_intake') {
      const result = await store.relayReply({ identityId: identity.id, body: inboundText, contextWamid: event.contextWamid ?? null });
      if (result.status === 'lead' && result.leadId && store.resolveLeadContext && store.relayAskMessage) {
        await enterVendorMode();
        const lead = await store.resolveLeadContext({ leadId: result.leadId, identityId: identity.id });
        const relayed = lead
          ? await store.relayAskMessage({ requestId: lead.requestId, vendorProfileId: lead.vendorProfileId, body: inboundText, senderRole: 'vendor' })
          : null;
        const body = !relayed
          ? 'That request is no longer open.'
          : relayed.ok
            ? relayed.filtered || maskContactDetails(inboundText).masked
              ? 'Sent to the buyer. We hid contact details.'
              : 'Sent to the buyer.'
            : relayFailureReply(relayed, 'Could not send. Try again in the app.');
        if (await writeOutbox(store, config, identity, thread.id, `lead-swipe:${event.wamid}`, body)) outbox += 1;
        return { outbox };
      }
      if (result.status !== 'none') {
        if (result.role === 'vendor') await enterVendorMode();
        if (await writeOutbox(store, config, identity, thread.id, `relay-text:${event.wamid}`, relayResultReply(result))) outbox += 1;
        return { outbox };
      }
      vendorText = result.isVendor === true;
    }

    // Prompt 101: vendor free text → buyer_vendor when linked (after commands / human).
    if (
      store.routeVendorInbound &&
      inboundText &&
      !event.replyId &&
      !keyword &&
      identity.userId
    ) {
      const routed = await store.routeVendorInbound({
        identityId: identity.id,
        body: inboundText,
      });
      if ((routed.status === 'ambiguous' && routed.options?.length) || routed.status === 'attached') {
        await enterVendorMode();
      }
      if (routed.status === 'ambiguous' && routed.options?.length) {
        if (await store.isRelayRefused?.(inboundText)) {
          if (await writeOutbox(store, config, identity, thread.id, `vendor-route-refused:${event.wamid}`, MESSAGE_REFUSED_COPY)) outbox += 1;
          return { outbox };
        }
        const buttons = routed.options.slice(0, 3).map((opt, index) => ({
          id: `lead:pick:${opt.lead_id}`,
          title: (opt.label || opt.lead_ref || `Lead ${index + 1}`).slice(0, 20),
        }));
        await store.setPendingAction?.(identity.id, 'vendor_lead_pick', {
          pendingBody: redactAccountNumbers(inboundText).text,
        });
        const inserted = await store.enqueueOutbox({
          identityId: identity.id,
          threadId: thread.id,
          idempotencyKey: `vendor-ambig:${event.wamid}`,
          payload: {
            channel: 'whatsapp',
            kind: 'interactive_buttons',
            body: routed.prompt ?? 'Which lead is this about?',
            buttons,
          },
          status: initialOutboxStatus(config, identity.phoneE164),
        });
        if (inserted.inserted) outbox += 1;
        return { outbox };
      }
      if (routed.status === 'attached') {
        const masked = maskContactDetails(inboundText);
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `vendor-route:${event.wamid}`,
          routed.refused
            ? MESSAGE_REFUSED_COPY
            : routed.filtered || masked.masked
              ? 'Relayed to the buyer (contact details hidden).'
              : 'Relayed to the buyer.',
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
    }

    const fcConfig = config.firstContactEnabled
      ? ((await store.loadFirstContactConfig?.()) ?? DEFAULT_FIRST_CONTACT_CONFIG)
      : null;

    if (keyword === 'menu') {
      if (fcConfig) {
        const menuOut = identity.userId
          ? buildReturningMenuOutbound(fcConfig, config.siteUrl)
          : buildWelcomeOutbound(fcConfig, config.siteUrl);
        outbox += await enqueueOutboundList(
          store,
          config,
          identity,
          thread.id,
          event.wamid,
          [menuOut],
        );
        return { outbox };
      }
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `menu:${event.wamid}`,
        menuBody(),
      );
      if (inserted) outbox += 1;
      return { outbox };
    }

    // Prompt 78: rules-first "status" / "my requests" (no model call).
    if (
      fcConfig &&
      (event.replyId === FIRST_CONTACT_BUTTONS.MY_REQUESTS ||
        detectStatusIntent(event.text))
    ) {
      const openReqs = store.listOpenRequestsForIdentity
        ? await store.listOpenRequestsForIdentity({
            identityId: identity.id,
            userId: identity.userId,
          })
        : [];
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `status:${event.wamid}`,
        formatOpenRequestsStatus(openReqs, config.siteUrl, fcConfig),
      );
      if (inserted) outbox += 1;
      return { outbox };
    }

    // A vendor's text with nowhere to go is answered, never dropped. Someone part way through a request of their own carries on.
    if (vendorText && !(await store.loadConversationState(thread.id)).session) {
      await enterVendorMode();
      if (await writeOutbox(store, config, identity, thread.id, `vendor-nowhere:${event.wamid}`, VENDOR_NOT_SENT_COPY)) outbox += 1;
      return { outbox };
    }

    // Prompt 78: Vendor intake path ("I am a vendor" button or ongoing vendor_intake state).
    if (fcConfig && event.replyId === FIRST_CONTACT_BUTTONS.VENDOR) {
      await enterVendorMode();
      if (store.updateIdentityState) {
        await store.updateIdentityState(identity.id, 'vendor_intake');
      }
      identity.identityState = 'vendor_intake';
      const started = startVendorIntake(fcConfig);
      if (store.saveVendorIntakeDraft) {
        await store.saveVendorIntakeDraft(identity.id, identity.phoneE164, started.draft);
      }
      outbox += await enqueueOutboundList(
        store,
        config,
        identity,
        thread.id,
        event.wamid,
        [started.outbound],
      );
      return { outbox };
    }

    if (
      fcConfig &&
      identity.identityState === 'vendor_intake' &&
      event.replyId !== FIRST_CONTACT_BUTTONS.MAKE_REQUEST
    ) {
      await enterVendorMode();
      const existingDraft =
        (await store.loadVendorIntakeDraft?.(identity.id)) ??
        startVendorIntake(fcConfig).draft;
      const stepRes = advanceVendorIntake(existingDraft, {
        replyId: event.replyId,
        text: event.text,
      });
      const savedDraft = store.saveVendorIntakeDraft
        ? await store.saveVendorIntakeDraft(identity.id, identity.phoneE164, stepRes.draft)
        : stepRes.draft;
      if (stepRes.completed) {
        const claim = store.createClaimToken
          ? await store.createClaimToken({
              identityId: identity.id,
              purpose: 'vendor_onboarding',
              vendorDraftId: savedDraft.id ?? null,
            })
          : null;
        const cleanSite = config.siteUrl.replace(/\/$/, '');
        const claimUrl = claim
          ? `${cleanSite}/auth/claim/?token=${encodeURIComponent(claim.token)}`
          : `${cleanSite}/vendor/onboarding/`;
        const body = interpolateTemplate(fcConfig.texts.vendor_complete_body, {
          site_url: cleanSite,
          claim_url: claimUrl,
        });
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `vendor-done:${event.wamid}`,
          body,
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
      if (stepRes.outbound) {
        outbox += await enqueueOutboundList(
          store,
          config,
          identity,
          thread.id,
          event.wamid,
          [stepRes.outbound],
        );
      }
      return { outbox };
    }

    // Prompt 78: First-contact welcome for new prospects & returning-user menu for linked users.
    if (fcConfig) {
      const state = identity.identityState ?? (identity.userId ? 'linked' : 'prospect');
      const tappedMakeRequest = event.replyId === FIRST_CONTACT_BUTTONS.MAKE_REQUEST;

      if (tappedMakeRequest) {
        if (!identity.userId && store.updateIdentityState) {
          await store.updateIdentityState(identity.id, 'buyer_capture');
          identity.identityState = 'buyer_capture';
        }
      } else if (state === 'prospect' && !identity.userId) {
        const parsedHint = event.text ? parseFreeTextRequest(event.text) : null;
        const looksLikeDirectRequest =
          Boolean(parsedHint?.draftPatch.categorySlug) && !isSimpleGreeting(event.text);
        if (!looksLikeDirectRequest) {
          outbox += await enqueueOutboundList(
            store,
            config,
            identity,
            thread.id,
            event.wamid,
            [buildWelcomeOutbound(fcConfig, config.siteUrl)],
          );
          return { outbox };
        }
        if (store.updateIdentityState) {
          await store.updateIdentityState(identity.id, 'buyer_capture');
          identity.identityState = 'buyer_capture';
        }
      } else if (identity.userId && isSimpleGreeting(event.text)) {
        const existingConv = await store.loadConversationState(thread.id);
        if (!existingConv.session || existingConv.session.step === 'done') {
          outbox += await enqueueOutboundList(
            store,
            config,
            identity,
            thread.id,
            event.wamid,
            [buildReturningMenuOutbound(fcConfig, config.siteUrl)],
          );
          return { outbox };
        }
      }
    }

    if (skipCaptureForMedia) {
      if (voiceConfirm) {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `media-confirm:${event.wamid}`,
          voiceConfirm,
        );
        if (inserted) outbox += 1;
      }
      return { outbox };
    }

    const planState = await store.loadPlanState(identity.userId);
    const gate = decideEntitlementGate({
      config,
      planState,
      pilotOverride: identity.pilotCaptureOverride,
      linkOutSentAt: identity.linkOutSentAt,
      freeRequestsUsed: identity.freeRequestsUsed,
      newUserFreeRequests: fcConfig?.newUserFreeRequests,
      referralCredits: identity.referralCredits,
      linkOutBodyTemplate: fcConfig?.texts.link_out_body,
      linkedAccount: Boolean(identity.userId),
    });

    if (gate.action === 'silent') {
      return { outbox };
    }

    if (gate.action === 'link_out') {
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `linkout:${identity.id}:${inboundAt.slice(0, 13)}`,
        gate.body,
      );
      if (inserted) {
        outbox += 1;
        await store.markLinkOutSent(identity.id, inboundAt);
      }
      return { outbox };
    }

    const existing = await store.loadConversationState(thread.id);
    let sessionBase = existing.session;

    if (keyword === 'restart') {
      const started = startCapture();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await store.saveConversationState({
        threadId: thread.id,
        session: started.session,
        draft: started.session.draft,
        schemaVersion: existing.schemaVersion || 1,
        expiresAt,
      });
      outbox += await enqueueOutboundList(
        store,
        config,
        identity,
        thread.id,
        event.wamid,
        started.outbound,
      );
      return { outbox };
    }

    if (keyword === 'cancel' && sessionBase) {
      const cancelled = advanceCapture(sessionBase, { kind: 'cancel' });
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await store.saveConversationState({
        threadId: thread.id,
        session: cancelled.session,
        draft: cancelled.session.draft,
        schemaVersion: existing.schemaVersion || 1,
        expiresAt,
      });
      outbox += await enqueueOutboundList(
        store,
        config,
        identity,
        thread.id,
        event.wamid,
        cancelled.outbound,
      );
      return { outbox };
    }

    if (sessionBase && isSessionStale(sessionBase) && !sessionBase.awaitingResumeChoice) {
      const resume = promptResumeOrRestart(sessionBase);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await store.saveConversationState({
        threadId: thread.id,
        session: resume.session,
        draft: resume.session.draft,
        schemaVersion: existing.schemaVersion || 1,
        expiresAt,
      });
      outbox += await enqueueOutboundList(
        store,
        config,
        identity,
        thread.id,
        event.wamid,
        resume.outbound,
      );
      return { outbox };
    }

    let captureInbound =
      event.replyId === FIRST_CONTACT_BUTTONS.MAKE_REQUEST
        ? null
        : inboundEventToCapture(captureEvent);

    // Optional Claude enrichment for messy free text (falls back to heuristic).
    if (captureInbound?.kind === 'text' && claude) {
      const enriched = await parseFreeTextWithOptionalClaude(captureInbound.text, claude);
      if (enriched.notes.includes('claude_enriched') && sessionBase) {
        sessionBase = {
          ...sessionBase,
          draft: { ...sessionBase.draft, ...enriched.draftPatch },
          gaps: [...sessionBase.gaps, ...enriched.gaps],
        };
      } else if (enriched.notes.includes('claude_enriched') && !sessionBase) {
        const started = startCapture();
        sessionBase = {
          ...started.session,
          draft: { ...started.session.draft, ...enriched.draftPatch },
          gaps: [...started.session.gaps, ...enriched.gaps],
        };
        // Keep captureInbound so advanceCapture still runs text path / confirm.
      }
    }

    let session: CaptureSession;
    let outbound: CaptureOutbound[];
    let draft: CaptureSession['draft'] | null = null;
    let completed = false;

    if (!sessionBase) {
      const started = startCapture();
      session = started.session;
      outbound = started.outbound;
      if (captureInbound) {
        const advanced = advanceCapture(session, captureInbound);
        session = advanced.session;
        outbound = [...outbound, ...advanced.outbound];
        draft = advanced.extracted ?? advanced.session.draft;
        completed = advanced.completed;
      }
    } else if (captureInbound) {
      const advanced = advanceCapture(sessionBase, captureInbound);
      session = advanced.session;
      outbound = advanced.outbound;
      draft = advanced.extracted ?? advanced.session.draft;
      completed = advanced.completed;
    } else {
      session = sessionBase;
      outbound = [
        {
          channel: 'whatsapp',
          kind: 'text',
          body: 'Please send a text reply, or tap a button.',
        },
      ];
    }

    if (completed && draft && store.createRequestFromCapture) {
      const created = await store.createRequestFromCapture({
        draft,
        whatsappBuyerId: buyerId,
        whatsappIdentityId: identity.id,
        buyerUserId: identity.userId,
        threadId: thread.id,
      });
      if (!created.ok) {
        const site = config.siteUrl.replace(/\/$/, '');
        const code = created.code;
        let body =
          'I could not save that request just now. Please try Submit again in a moment, or type Edit to change the details.';
        if (code === 'plan_limit_reached') {
          body = identity.userId
            ? `You've used your Free plan requests for this month. Open AskAlert to upgrade or track open asks: ${site}/app/requests/`
            : `You've used your free WhatsApp asks. Create your account to keep going: ${site}/app/`;
        } else if (code === 'date_in_past') {
          body = 'That date is in the past. Type Edit and choose today or a later date.';
        } else if (code === 'incomplete_draft') {
          body = 'I still need a few details before I can save this. Type Edit to review.';
        }
        outbound = [{ channel: 'whatsapp', kind: 'text', body }];
      } else if (created.needsClarification) {
        // Service could not be identified — stub request created with needs_clarification.
        // Ask the buyer one focused question instead of a full confirmation.
        const request = created.request;
        if (media?.linkPhotos) {
          await media.linkPhotos(thread.id, request.id);
        }
        const categoryLabel = draft.categorySlug
          ? draft.categorySlug.replace(/-/g, ' ')
          : 'your request';
        outbound = [
          {
            channel: 'whatsapp',
            kind: 'text',
            body: `Your request is saved (ref: ${request.requestRef}). To find the right vendors, I need one more detail: what specific ${categoryLabel} service do you need? For example: laundry, dry cleaning, or ironing.`,
          },
        ];
        session = { ...session, step: 'confirm', draft };
      } else {
        const request = created.request;
        if (media?.linkPhotos) {
          await media.linkPhotos(thread.id, request.id);
        }
        // Guest free-ask counter is incremented inside request_create after a
        // successful insert so plan metering and guest allowance stay in one place.
        let confirmBody = confirmationMessage({
          requestRef: request.requestRef,
          summary: request.summary,
          summaryLines: formatDraftSummaryLines(draft),
          siteUrl: config.siteUrl,
        });
        if (fcConfig && !identity.userId && store.createClaimToken) {
          const claim = await store.createClaimToken({
            identityId: identity.id,
            purpose: 'buyer_claim',
          });
          if (claim) {
            const cleanSite = config.siteUrl.replace(/\/$/, '');
            const claimUrl = `${cleanSite}/auth/claim/?token=${encodeURIComponent(claim.token)}`;
            const offer = interpolateTemplate(fcConfig.texts.claim_offer_body, {
              site_url: cleanSite,
              claim_url: claimUrl,
            });
            confirmBody = `${confirmBody}\n\n${offer}`;
          }
        }
        outbound = [
          {
            channel: 'whatsapp',
            kind: 'text',
            body: confirmBody,
          },
        ];
        session = {
          ...session,
          step: 'done',
          draft,
        };
      }
    }

    if (session.gaps.length > 0 && store.persistCatalogGaps) {
      await store.persistCatalogGaps({ gaps: session.gaps, identityId: identity.id });
    }

    if (voiceConfirm) {
      outbound = [
        { channel: 'whatsapp', kind: 'text', body: voiceConfirm },
        ...outbound,
      ];
    }

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await store.saveConversationState({
      threadId: thread.id,
      session,
      draft: draft ?? session.draft,
      schemaVersion: existing.schemaVersion || 1,
      expiresAt,
    });

    outbox += await enqueueOutboundList(
      store,
      config,
      identity,
      thread.id,
      event.wamid,
      outbound,
    );

    store.log(
      assertLogSafe({
        event: 'inbound_processed',
        kind: event.kind,
        identity: phoneLogToken(phoneE164),
        wamid: event.wamid,
        outbox,
        completed,
      }),
    );

    return { outbox };
  } finally {
    if (store.unlockIdentity) {
      await store.unlockIdentity(identity.id);
    }
  }
}

/**
 * Process one webhook_event job with source=whatsapp.
 * Idempotent by wamid / outbox idempotency_key / status unique key.
 */
export async function processWhatsAppWebhookJob(
  input: ProcessJobInput,
): Promise<ProcessJobResult> {
  const { config, payload, eventIds, store } = input;

  const parsed = parseWhatsAppWebhook(payload, config.phoneNumberId);
  if (!parsed.ok) {
    await store.markWebhookProcessed(eventIds, parsed.errorCode);
    return {
      ok: false,
      errorCode: parsed.errorCode,
      inboundProcessed: 0,
      statusesProcessed: 0,
      outboxWritten: 0,
      deadLetter: true,
    };
  }

  if (parsed.ignoredPhoneNumberId) {
    await store.markWebhookProcessed(eventIds);
    store.log(assertLogSafe({ event: 'ignored_phone_number_id' }));
    return {
      ok: true,
      inboundProcessed: 0,
      statusesProcessed: 0,
      outboxWritten: 0,
    };
  }

  let outboxWritten = 0;
  let inboundProcessed = 0;
  let statusesProcessed = 0;

  for (const status of parsed.statuses) {
    const result = await store.recordStatusEvent(status);
    if (result.inserted) statusesProcessed += 1;
  }

  let retryCode: string | null = null;
  for (const event of parsed.inbound) {
    const result = await processInboundEvent(event, config, store, input.claude, input.media);
    inboundProcessed += 1;
    outboxWritten += result.outbox;
    if (result.retry) retryCode = result.errorCode ?? 'stt_upstream';
  }

  if (retryCode) {
    return {
      ok: false,
      errorCode: retryCode,
      inboundProcessed,
      statusesProcessed,
      outboxWritten,
    };
  }

  await store.markWebhookProcessed(eventIds);

  return {
    ok: true,
    inboundProcessed,
    statusesProcessed,
    outboxWritten,
  };
}

// Re-export for store wiring / tests
export { buildCreateRequestRow };
