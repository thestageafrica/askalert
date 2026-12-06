import { maskContactDetails } from '@askalert/channels';
import { parseChooseButtonReply } from '@askalert/core';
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
    | { ok: true; request: CreatedRequest }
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

async function processInboundEvent(
  event: InboundEvent,
  config: WhatsAppInboundConfig,
  store: WhatsAppStore,
  claude?: ClaudeFreeTextClient | null,
  media?: InboundMediaHooks | null,
): Promise<{ outbox: number; retry?: boolean; errorCode?: string }> {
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
      storedBody = masked.text;
      filtered = masked.masked;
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

    // Prompt 78: Vendor intake path ("I am a vendor" button or ongoing vendor_intake state).
    if (fcConfig && event.replyId === FIRST_CONTACT_BUTTONS.VENDOR) {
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
      } else {
        const request = created.request;
        if (media?.linkPhotos) {
          await media.linkPhotos(thread.id, request.id);
        }
        if (gate.usesFreeAllowance && store.incrementFreeRequestsUsed) {
          await store.incrementFreeRequestsUsed(identity.id);
        }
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
