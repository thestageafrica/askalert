import {
  buildVendorAskTypePrompt,
  maskContactDetails,
  restoreKeptPhones,
  type RelayPhonePass,
  parseAssistSuggestionButtonReply,
  parseLeadActionButtonReply,
  parseLeadAskButtonReply,
  parseLeadPickButtonReply,
  type ChatMediaStored,
  type ReceiveChatMediaInput,
  isAllowlisted,
} from '@askalert/channels';
import { isUsernameAccountKey, parseAskQuestionButtonReply, parseChooseButtonReply, usernameAccountKey, webLinks, WINDOW_COPY, detectWindowCode } from '@askalert/core';
import {
  advanceCapture,
  buildCreateRequestRow,
  confirmationMessage,
  encodeReplyId,
  formatDraftSummaryLines,
  isSessionStale,
  promptResumeOrRestart,
  promptContinueRequest,
  resumeAtGap,
  constrainedOptionsForPrompt,
  normaliseTranscript,
  parseFreeTextRequest,
  startCapture,
  type CaptureOutbound,
  type CaptureSession,
} from '@askalert/conversation';
import {
  CHAT_PEOPLE_COPY,
  chatWordReply,
  detectChatWord,
  type ChatWordResult,
  detectCommandKeyword,
  detectPhoneVerifyCode,
  detectLoginCode,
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
import { CLUB_CODE_STORED_AS, clubJoinReply, detectClubJoinCode, type ClubJoinResult } from './club-join';
import { PLUG_CODE_STORED_AS, detectPlugJoin } from './plug-join';
import { assertLogSafe } from './log-safe';
import { inboundEventToCapture } from './map-capture';
import { initialOutboxStatus } from './outbox-status';
import { parseWhatsAppWebhook } from './parse';
import { hashPhoneE164, normalizeWaIdToE164, phoneLogToken } from './phone';
import { hashWhatsAppUserId, sealWhatsAppUserId } from './user-id';
import {
  parseFreeTextWithOptionalClaude,
  type ClaudeFreeTextClient,
} from './claude-freetext';
import { CHAT_KINDS_COPY, TEXT_FIRST_COPY, VOICE_PAID_COPY, mediaOffCopy, mediaRefusedCopy, mediaStoredCopy } from './chat-media-copy';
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
  /** A member of staff took this chat over (not only asked for). The bot says nothing. */
  staffHeld?: boolean;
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

/** A chat file kept while the sender picks a chat. The caption is masked. */
type HeldMedia = { kind: 'image' | 'voice'; wamid: string; graphMediaId: string; sha256Hint?: string; caption: string | null };
const heldMediaOf = (value: unknown): HeldMedia | null => {
  const v = (value ?? {}) as Record<string, unknown>;
  if ((v.kind !== 'image' && v.kind !== 'voice') || typeof v.wamid !== 'string' || typeof v.graphMediaId !== 'string') return null;
  return {
    kind: v.kind, wamid: v.wamid, graphMediaId: v.graphMediaId, caption: typeof v.caption === 'string' ? v.caption : null,
    ...(typeof v.sha256Hint === 'string' ? { sha256Hint: v.sha256Hint } : {}),
  };
};

/** Where a chat file would go, and whether this person may send it. */
export type ChatMediaRoute = {
  status: 'target' | 'ask' | 'lead' | 'closed' | 'none' | 'duplicate' | 'human_controlled';
  role?: 'buyer' | 'vendor';
  conversationId?: string;
  allowed?: boolean;
  reason?: string;
  units?: number;
  maxSeconds?: number;
  voiceAllowed?: boolean;
  options?: { conversationId: string; title: string }[];
};

export type InboundMediaHooks = {
  receiveChat?: (input: ReceiveChatMediaInput) => Promise<ChatMediaStored>;
  ingest: (input: InboundMediaIngestInput) => Promise<InboundMediaIngestResult>;
  linkPhotos?: (threadId: string, requestId: string) => Promise<void>;
};

export type CreatedRequest = {
  id: string;
  requestRef: string;
  summary: string;
};

export type WhatsAppStore = {
  /** The Assist and Autopilot switches. Absent means both are off. */
  agentModes?: () => Promise<{ assist: boolean; autopilot: boolean }>;
  lockIdentity: (identityId: string) => Promise<void>;
  unlockIdentity?: (identityId: string) => Promise<void>;
  upsertIdentity: (input: {
    /** The number, or the key made from the user ID when no number was sent. */
    phoneE164: string;
    /** Null when no number was sent. */
    phoneHash: string | null;
    userIdHash: string | null;
    userIdSealed: string | null;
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
    identityId: string | null;
    acceptSenderNumber?: boolean;
  }) => Promise<{
    outcome: PhoneVerifyOutcome;
    senderAvailable?: boolean;
    mergedRequests?: number;
    vendorLinked?: boolean;
  }>;
  /** The one-time code in the app's pull-up message. Only this number's own, unused code opens the window. */
  /** The one invitation to the WhatsApp Channel for this person, or null when there is none to send. Asking counts as sending it. */
  channelInvite?: (identityId: string) => Promise<string | null>;
  useWindowCode?: (input: { identityId: string; code: string; wamid: string }) => Promise<{ outcome: 'opened' | 'expired' | 'again'; body?: string }>;
  /** A tap on the reminder before the window closes. The answer to send, or null. */
  windowReminder?: (identityId: string, action: 'keep' | 'stop') => Promise<string | null>;
  /** True when "Hi" from this account only opens the 24-hour window (switch window_prompt_enabled). */
  hiOpensWindow?: (identityId: string) => Promise<boolean>;
  /** Staff suspended or closed the account behind this number. The notice comes once for each decision, then nothing. */
  accountCheck?: (identityId: string) => Promise<{ state: 'suspended' | 'banned'; notice?: string } | null>;
  /** Join Ivy Club with a one-time code: verifies and links the number, then makes the account a member. */
  clubJoin?: (input: { senderPhoneE164: string; code: string; wamid: string; identityId: string | null }) => Promise<ClubJoinResult>;
  loadFirstContactConfig?: () => Promise<FirstContactConfig>;
  updateIdentityState?: (identityId: string, state: IdentityState) => Promise<void>;
  /** "JOIN <code>" from a friend's invite. Says nothing back: the sender never learns whether a code exists. */
  plugJoin?: (input: { identityId: string; code: string }) => Promise<void>;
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
    quoteId?: string | null;
    listAtSeconds?: number | null;
  }) => Promise<{ ok: true; bookingId?: string | null; notice?: string | null } | { ok: false; error: string }>;
  /** Signing in to the web by WhatsApp. `reply` answers 'none' when no sign-in is waiting for a 1 or 2. */
  signIn?: {
    code: (code: string, phoneE164: string, wamid: string) => Promise<{ result: string; browser?: string; os?: string; place?: string | null }>;
    reply: (phoneE164: string, allow: boolean, wamid: string) => Promise<{ result: string }>;
    /** BLOCK after a reset by WhatsApp. False when there was none: the word is then an ordinary message. */
    block?: (phoneE164: string) => Promise<boolean>;
  };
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
    ttlMinutes?: number,
  ) => Promise<void>;
  clearPendingAction?: (identityId: string) => Promise<void>;
  /** True when a counterpart message arrived after this person's last question and that question is stale. */
  flowYields?: (identityId: string) => Promise<boolean>;
  /** The Reply tap makes that chat the active one for this phone. */
  setActiveChat?: (input: { identityId: string; conversationId: string; source: 'reply_tap' | 'swipe' | 'pick' }) => Promise<void>;
  /** The request's title as this person may read it, for "Sent to the buyer for <title> ✓". */
  chatTitle?: (input: { identityId: string; conversationId: string }) => Promise<string | null>;
  /** The other side of a chat as this phone may know it: a vendor's business name, or a buyer's first name. */
  /** True when this number belongs to a vendor, so help can speak to a vendor. */
  isVendorIdentity?: (identityId: string) => Promise<boolean>;
  /** Ends a team hold that has had no desk activity for the given hours. True when it ended just now. */
  expireHumanHold?: (threadId: string, hours: number) => Promise<boolean>;
  /** The lead a template alert was about, found from the alert message the vendor replied to. */
  leadForWamid?: (identityId: string, wamid: string) => Promise<string | null>;
  /** A lead as its vendor may read it: the buyer's first name and the request title. */
  leadLabel?: (input: { identityId: string; leadId: string }) => Promise<{ party: string | null; title: string | null } | null>;
  chatParty?: (input: { identityId: string; conversationId: string }) => Promise<string | null>;
  /** What happened to an inbound message. Ids and codes only. */
  recordOutcome?: (input: {
    identityId: string | null;
    messageId?: string | null;
    outcome: InboundOutcome;
    route?: string | null;
    conversationId?: string | null;
    errorCode?: string | null;
  }) => Promise<void>;
  /** A typed reply in a buyer and vendor chat: the database finds the chat, checks the side and sends it. */
  /** BLOCK, UNBLOCK or REPORT. 'none' when it is not about a chat: the word is then an ordinary message. */
  chatWord?: (identityId: string, word: 'block' | 'unblock' | 'report', contextWamid: string | null) => Promise<ChatWordResult>;
  relayReply?: (input: {
    identityId: string;
    body: string;
    contextWamid?: string | null;
    conversationId?: string | null;
  }) => Promise<RelayReplyResult>;
  /** True when the message being replied to is one a buyer or vendor sent this phone, or a lead alert. */
  isVendorMessage?: (identityId: string, wamid: string) => Promise<boolean>;
  /** "Not for them? Cancel" on a relay confirmation. */
  cancelRelay?: (input: { identityId: string; messageId: string }) => Promise<CancelRelayStatus>;
  /** The Decline button of a new-lead alert. */
  declineLead?: (input: { identityId: string; leadId: string }) => Promise<{ status: 'declined' | 'closed' | 'failed' }>;
  /** Would the chat refuse this text? Asked before an unsent text is parked for the lead pick. */
  isRelayRefused?: (body: string) => Promise<boolean>;
  /** Prompt 101: ensure buyer_vendor + send. The body is as typed: the database judges it, then masks it. */
  /** Which phone numbers may pass: the database decides, by chat, or for held text by the sender's chats. */
  relayPhonePass?: (input: { body: string; conversationId?: string; identityId?: string }) => Promise<RelayPhonePass>;
  relayAskMessage?: (input: {
    requestId: string;
    vendorProfileId: string;
    body: string;
    senderRole: 'buyer' | 'vendor';
  }) => Promise<
    | { ok: true; conversationId: string; filtered?: boolean; messageId?: string; undo?: RelayUndo }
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
    /** With `undo` only. */
    messageId?: string;
    undo?: RelayUndo;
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
    /** When the stored draft last changed. */
    updatedAt?: string | null;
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
    /** The request this draft already saved while waiting for an account. */
    savedRequestId?: string | null;
  }) => Promise<
    | { ok: true; needsClarification?: boolean; waiting?: boolean; request: CreatedRequest }
    | { ok: false; code: string }
  >;
  /** A request whose buyer we asked "should we still send it?". */
  pendingWaitingConfirm?: (identityId: string) => Promise<string | null>;
  confirmWaiting?: (input: { requestId: string; identityId: string; send: boolean }) => Promise<{ ok: boolean; reason?: string; requestRef?: string }>;
  persistCatalogGaps?: (input: {
    gaps: CaptureSession['gaps'];
    identityId: string;
  }) => Promise<void>;
  recordStatusEvent: (event: StatusEvent) => Promise<{ inserted: boolean }>;
  bumpInboundRate: (
    identityId: string,
    limit: number,
  ) => Promise<{ allowed: boolean; noticeNeeded: boolean }>;
  chatMediaCheck?: (input: {
    identityId: string;
    kind: 'image' | 'voice';
    wamid: string;
    contextWamid: string | null;
    conversationId: string | null;
  }) => Promise<ChatMediaRoute>;
  markLinkOutSent: (identityId: string, at: string) => Promise<void>;
  loadPlanState: (userId: string | null) => Promise<import('@askalert/core').UserPlanState | null>;
  markWebhookProcessed: (eventIds: string[], errorCode?: string) => Promise<void>;
  /** A message from a number that cannot be answered: counted, never stored. */
  recordRefusedContact?: (input: { reason: 'reply_mode_off' | 'not_allowlisted'; stopPhone: string | null; stopUserIdHash?: string | null }) => Promise<void>;
  /** The number or key a user ID is already known by. Null when it is new. */
  senderKey?: (userIdHash: string) => Promise<string | null>;
  clearWebhookPayloads?: (eventIds: string[]) => Promise<void>;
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

/** A request saved for a number with no account: what happens next, with the link that does it. */
async function waitingBody(store: WhatsAppStore, config: WhatsAppInboundConfig, identity: IdentityRecord, requestRef: string): Promise<string> {
  const saved = `Your request is saved (ref: ${requestRef}) and will go to vendors once your account is linked.`;
  const url = await claimUrlFor(store, config, identity);
  return url ? `${saved}\n\nCreate your account: ${url}` : `${saved}\n\nReply LINK for your account link.`;
}

async function accountBody(store: WhatsAppStore, config: WhatsAppInboundConfig, identity: IdentityRecord): Promise<string> {
  const site = config.siteUrl.replace(/\/$/, '');
  if (identity.userId) {
    return `Your number is already linked to your AskAlert account. See your requests: ${site}/app/requests/`;
  }
  const url = await claimUrlFor(store, config, identity);
  return url ? `Create your AskAlert account: ${url}` : 'I could not make your account link just now. Reply LINK to try again.';
}

async function claimUrlFor(store: WhatsAppStore, config: WhatsAppInboundConfig, identity: IdentityRecord): Promise<string | null> {
  const claim = await store.createClaimToken?.({ identityId: identity.id, purpose: 'buyer_claim' });
  return claim ? `${config.siteUrl.replace(/\/$/, '')}/auth/claim/?token=${encodeURIComponent(claim.token)}` : null;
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

function signInCopy(out: { result: string; browser?: string; os?: string; place?: string | null }, siteUrl: string): string {
  switch (out.result) {
    case 'ask':
      return (
        `A sign-in to your AskAlert account was started from ${out.browser ?? 'a browser'} on ${out.os ?? 'an unknown system'}${out.place ? `, near ${out.place}` : ''}.\n\n` +
        'Reply 1 to allow, 2 to block. Only allow it if you started it yourself.'
      );
    case 'no_account':
      return `No AskAlert account uses this number yet. Create my account: ${siteUrl.replace(/\/$/, '')}/auth/sign-up/`;
    case 'allowed':
      return 'Done. Go back to your browser to continue.';
    case 'frozen':
      return 'Your AskAlert account is now frozen and signed out everywhere. Contact support to unfreeze it.';
    case 'blocked':
      return 'Blocked. Nobody was signed in. We have emailed you: if you did not start this, change your password.';
    default:
      return 'That sign-in code is not active. Start again on the sign-in page and send the new code.';
  }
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

export type InboundOutcome =
  | 'answered'
  | 'routed'
  | 'refused'
  | 'ambiguous'
  | 'human_handoff'
  | 'rate_limited'
  | 'blocked'
  | 'duplicate'
  | 'error'
  | 'fallback'
  | 'failed';

/**
 * 'held': the message leaves for the other person's WhatsApp after this many seconds. 'app': nothing is about to leave. 'off': there is no
 * time to cancel. Not there: the database does not know it yet, and the message leaves at once.
 */
export type RelayUndo = { state: 'held' | 'app' | 'off'; seconds?: number };

type RelayReplyResult = {
  /**
   * 'lead': a swipe-reply to a new-lead alert whose chat is not open yet.
   * 'ask': two or more chats heard from within 30 minutes, so the person is asked which one.
   */
  status: 'sent' | 'refused' | 'failed' | 'closed' | 'none' | 'lead' | 'ask' | 'human_controlled';
  leadId?: string;
  role?: 'buyer' | 'vendor';
  filtered?: boolean;
  isVendor?: boolean;
  conversationId?: string;
  /** The message that was sent, for the Cancel button. */
  messageId?: string;
  undo?: RelayUndo;
  /** Where it went: the other side's WhatsApp, their app chat only, or still being checked. */
  delivery?: 'whatsapp' | 'app' | 'review';
  /** The request's title as this person may read it. */
  title?: string;
  error?: string;
  options?: { conversationId: string; title: string }[];
};

export type CancelRelayStatus = 'cancelled' | 'withdrawn' | 'already' | 'delivered' | 'sent' | 'too_late' | 'not_found';

const RELAY_CANCEL = /^relay:cancel:([0-9a-f-]{36})$/i;
/** WhatsApp button titles stop at 20 characters; this is exactly 20. */
const CANCEL_TITLE = 'Not for them? Cancel';
/** What staff read in place of the pull-up message. */
const WINDOW_CODE_STORED_AS = '[turned WhatsApp alerts on]';
const CANCEL_COPY: Record<CancelRelayStatus, string> = {
  cancelled: 'Cancelled, nothing was sent.',
  withdrawn: 'Cancelled. It was taken out of the app chat.',
  already: 'That message is already cancelled.',
  delivered: 'It has already been delivered, so it cannot be cancelled.',
  sent: 'It already went to them, so it cannot be cancelled.',
  too_late: 'The 2 minutes to cancel have passed, so it stays sent.',
  not_found: 'I could not find a message to cancel.',
};
/** How long a question waits for a typed answer unless configured. */
const DEFAULT_QUESTION_EXPIRY_MINUTES = 120;
const RELAY_BUTTON = /^relay:reply:([0-9a-f-]{36})$/i;
const RELAY_PICK = /^relay:pick:([0-9a-f-]{36})$/i;
/** How long an unsent text waits for the answer to "Which chat is this for?". */
const CHAT_PICK_HOLD_MINUTES = 10;
/** A typed step older than this, with a counterpart message since, no longer holds the next text. */
const TYPED_STEP_FRESH_KINDS = new Set(['vendor_quote_input', 'assist_edit_prompt', 'vendor_lead_pick']);

const VENDOR_NOT_SENT_COPY =
  'I did not send that to anyone. Tap Reply on a buyer message, or Quote or Ask on a lead. To request a service yourself, send menu.';

const relayResultReply = (result: RelayReplyResult, party: string): string => {
  if (result.status === 'refused') return MESSAGE_REFUSED_COPY;
  if (result.status === 'closed') return 'That chat is no longer open.';
  if (result.status === 'human_controlled') return HUMAN_WAIT_COPY;
  if (result.status === 'failed') {
    if (result.error === 'plan_limit_reached') {
      return 'Your chat allowance is used up, so this was not sent. Open the AskAlert app to see your plan and how many messages you have left.';
    }
    const people = CHAT_PEOPLE_COPY[result.error ?? ''];
    if (people) return people;
    if (result.error === 'rate_limited') return 'You are sending messages too fast. Wait a minute and try again.';
    return 'Could not send that. Try again in the app.';
  }
  const to = party;
  const forTitle = result.title ? ` for ${result.title}` : '';
  let text = `Sent to ${to}${forTitle} ✓`;
  if (result.filtered) text += ' We hid contact details.';
  if (result.delivery === 'app') {
    text += ` They will see it in the app chat: they cannot get it on WhatsApp right now.`;
  } else if (result.delivery === 'review') {
    text += ' It is being checked first.';
  }
  return text;
};

/** "Sent to the buyer for <title> ✓", the one confirmation line every routed message gets. */
const sentLine = (to: string, title: string | null | undefined, filtered: boolean): string =>
  `Sent to ${to}${title ? ` for ${title}` : ''} ✓${filtered ? ' We hid contact details.' : ''}`;

/** The same line while the message still waits. */
const sendingLine = (sent: string, seconds: number): string => sent.replace(/^Sent to ([\s\S]+?) ✓/, (_all, to: string) => `Sending to ${to} in ${seconds} s.`);

const HUMAN_WAIT_COPY =
  'A member of the AskAlert team is handling your support chat, so the assistant is paused. Send menu to go back to the assistant.';
/** The one line a buyer may get while staff hold the chat, and only if the owner has switched it on. */
const STAFF_HOLDING_COPY = 'Thanks. A member of the AskAlert team has your message and will reply here.';
const DRAFT_OPEN_COPY = 'You have an unfinished request. Reply Continue, Cancel or Menu.';
const BLOCKED_COPY = 'This number cannot use AskAlert chat right now. Please contact support from the AskAlert app.';
const FALLBACK_COPY = 'Sorry, I could not handle that message. Send menu to start again.';
const ERROR_COPY = 'Something went wrong on our side. Your message was not lost. Please try again in a minute.';
/** A hold for the team ends after this many hours with no desk activity. */
const HUMAN_HOLD_HOURS = 12;
const HOLD_ENDED_COPY = 'Support chat closed. Send menu to continue.';
const LEAD_PICK_COPY = 'Which lead is this for?';
const RATE_CARD_COPY = 'Quotes from your rate card are not available on WhatsApp yet. Here is the normal quote: send your price.';
const CHAT_PICK_COPY = 'Which chat is this for?';
const PICK_EXPIRED_COPY = 'That question has expired. Send your message again.';

/** Title for a button (20 chars) or a list row (24): cut cleanly and keep two chats with one title apart. */
const pickTitles = (titles: string[], max: number): string[] =>
  titles.map((raw, index) => {
    const clean = raw.replace(/\s+/g, ' ').trim() || `Chat ${index + 1}`;
    const seen = titles.slice(0, index).filter((t) => t === raw).length;
    const suffix = seen > 0 ? ` (${seen + 1})` : '';
    return `${clean.slice(0, max - suffix.length)}${suffix}`;
  });

/** What a sender reads when the chat refuses a message. The web app says the same. */
const MESSAGE_REFUSED_COPY = "This message can't be sent. Please keep payments and contact details inside AskAlert.";

const relayFailureReply = (relayed: { error: string; message?: string }, fallback: string): string =>
  relayed.error === 'moderator_blocked' ? MESSAGE_REFUSED_COPY : (CHAT_PEOPLE_COPY[relayed.error] ?? relayed.message ?? fallback);

type InboundResult = {
  outbox: number;
  retry?: boolean;
  errorCode?: string;
  /** A number that cannot be answered: counted, nothing stored. */
  refused?: boolean;
  /** The message held a one-time code: the stored webhook copy goes too. */
  clearPayload?: boolean;
  /** Silence that is on purpose (a blocked number, a repeated message, a rate limit already told). */
  quiet?: InboundOutcome;
};

/** What the run learned about the message, for the outcome record and the never-silent answer. */
type InboundContext = {
  identity?: IdentityRecord;
  threadId?: string;
  messageId?: string | null;
  route?: string;
  outcome?: InboundOutcome;
  conversationId?: string | null;
};

/**
 * Every inbound message ends with a recorded outcome and an answer the sender can see, or on purpose with neither
 * (blocked, repeated, rate-limited after the notice). A failure is answered once, recorded, then rethrown so the job
 * retries and, if it keeps failing, reaches the dead letters and the admins.
 */
async function processInboundEvent(
  event: InboundEvent,
  config: WhatsAppInboundConfig,
  baseStore: WhatsAppStore,
  claude?: ClaudeFreeTextClient | null,
  media?: InboundMediaHooks | null,
): Promise<InboundResult> {
  const ctx: InboundContext = {};
  const record = async (outcome: InboundOutcome, errorCode?: string): Promise<void> => {
    try {
      await baseStore.recordOutcome?.({
        identityId: ctx.identity?.id ?? null,
        messageId: ctx.messageId ?? null,
        outcome,
        route: ctx.route ?? null,
        conversationId: ctx.conversationId ?? null,
        errorCode: errorCode ?? null,
      });
    } catch {
      baseStore.log(assertLogSafe({ event: 'outcome_record_failed' }));
    }
  };
  const answer = async (key: string, body: string): Promise<number> => {
    if (!ctx.identity || !ctx.threadId) return 0;
    try {
      return (await writeOutbox(baseStore, config, ctx.identity, ctx.threadId, key, body, { replyToInbound: true })) ? 1 : 0;
    } catch {
      return 0;
    }
  };

  let result: InboundResult;
  try {
    result = await processInboundEventInner(event, config, baseStore, ctx, claude, media);
  } catch (err) {
    const errorCode = (err instanceof Error ? err.message : 'inbound_failed').slice(0, 60);
    await answer(`error:${event.wamid}`, ERROR_COPY);
    await record('error', errorCode);
    throw err;
  }
  if (result.retry || result.refused) return result;
  if (result.quiet) {
    await record(result.quiet);
    return result;
  }
  if (result.outbox === 0 && ctx.identity && ctx.threadId && Boolean((event.text ?? '').trim() || event.replyId)) {
    // Nothing was said back and nothing was meant to be silent.
    const written = await answer(`fallback:${event.wamid}`, FALLBACK_COPY);
    await record('fallback');
    return { ...result, outbox: written };
  }
  await record(ctx.outcome ?? 'answered');
  return result;
}

async function processInboundEventInner(
  event: InboundEvent,
  config: WhatsAppInboundConfig,
  baseStore: WhatsAppStore,
  ctx: InboundContext,
  claude?: ClaudeFreeTextClient | null,
  media?: InboundMediaHooks | null,
): Promise<InboundResult> {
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
    enqueueOutbox: (input) => {
      if (!ctx.route) ctx.route = input.idempotencyKey.split(':')[0]?.slice(0, 40);
      // Everything queued while handling an inbound message is an answer to that message: free-form in their open
      // window, never metered, never held back by their plan.
      return baseStore.enqueueOutbox({
        ...input,
        payload: { ...input.payload, replyToInbound: true, ...(vendorMode ? { party_mode: 'vendor' } : {}) },
      });
    },
    // A typed step older than 10 minutes, with a counterpart message delivered since, no longer holds the next text.
    getPendingAction: baseStore.getPendingAction
      ? async (identityId: string) => {
          const pendingNow = await baseStore.getPendingAction?.(identityId);
          if (pendingNow && TYPED_STEP_FRESH_KINDS.has(pendingNow.kind) && baseStore.flowYields && baseStore.clearPendingAction) {
            if (await baseStore.flowYields(identityId)) {
              await baseStore.clearPendingAction(identityId);
              return null;
            }
          }
          return pendingNow ?? null;
        }
      : undefined,
  };
  /** Autopilot belongs to an account, so a number with none is not offered it. */
  const modesFor = async (who: { userId: string | null }) => {
    const modes = await store.agentModes?.();
    return modes && !who.userId ? { ...modes, autopilot: false } : modes;
  };
  const number = event.waId ? normalizeWaIdToE164(event.waId) : null;
  const userIdHash = event.userId ? await hashWhatsAppUserId(event.userId, config.phoneHashSecret) : null;
  const userIdKey = userIdHash ? usernameAccountKey(userIdHash) : null;
  const hasNumber = number !== null && !isUsernameAccountKey(number);
  // An ID seen before beside a number still means that number.
  let phoneE164 = hasNumber ? number : userIdHash ? ((await store.senderKey?.(userIdHash)) ?? userIdKey) : null;
  if (!phoneE164) {
    store.log(assertLogSafe({ event: 'skip_bad_wa_id', wamid: event.wamid }));
    return { outbox: 0, quiet: 'blocked' };
  }

  // Replies off, or not on the allow list: nothing about this number is kept.
  const refused = config.replyMode === 'off' ? 'reply_mode_off'
    : config.replyMode === 'allowlist' && ![phoneE164, userIdKey].some((id) => id && isAllowlisted(config.allowlist, id)) ? 'not_allowlisted'
    : null;
  if (refused && store.recordRefusedContact) {
    // Verifying a number an account asked to verify needs no record of the chat.
    const code = detectPhoneVerifyCode(event.text);
    if (code) await store.completePhoneVerification?.({ senderPhoneE164: phoneE164, code, wamid: event.wamid, identityId: null });
    const joinCode = detectClubJoinCode(event.text);
    if (joinCode) await store.clubJoin?.({ senderPhoneE164: phoneE164, code: joinCode, wamid: event.wamid, identityId: null });
    await store.recordRefusedContact({ reason: refused, ...(detectCommandKeyword(event.text) === 'stop' ? { stopPhone: phoneE164, stopUserIdHash: userIdHash } : { stopPhone: null }) });
    return { outbox: 0, refused: true };
  }

  // An invite code: noted for later, then the message is an ordinary hello. The code goes no further than this.
  const plugCode = detectPlugJoin(event.text);
  if (plugCode) event = { ...event, text: 'Hello' };

  const phoneHash = isUsernameAccountKey(phoneE164) ? null : await hashPhoneE164(phoneE164, config.phoneHashSecret);
  const inboundAt = new Date(event.timestamp * 1000).toISOString();

  const { identity, created } = await store.upsertIdentity({
    phoneE164,
    phoneHash,
    userIdHash,
    userIdSealed: event.userId ? await sealWhatsAppUserId(event.userId, config.phoneHashSecret) : null,
    waProfileName: event.profileName,
    inboundAt,
  });

  phoneE164 = identity.phoneE164;
  // On the pilot list by either: the replies queued below go by the number or key of the row.
  config = { ...config, allowlist: [...config.allowlist, phoneE164] };
  ctx.identity = identity;
  await store.lockIdentity(identity.id);
  try {
    const buyerId = await store.ensureBuyer(identity.id, event.profileName ?? '');

    if (created || !identity.optedInAt) {
      await store.recordConsent(identity.id);
    }

    const rate = await store.bumpInboundRate(identity.id, config.inboundRatePerMinute);
    const thread = await store.findOrCreateThread(identity.id);
    ctx.threadId = thread.id;
    const titleFor = async (conversationId?: string): Promise<string | null> => {
      if (!conversationId || !store.chatTitle) return null;
      try {
        return await store.chatTitle({ identityId: identity.id, conversationId });
      } catch {
        return null;
      }
    };

    /** Who the message went to: the vendor's business name or the buyer's first name, else "the vendor" or "the buyer". */
    const passPhones = async (body: string, scope: { conversationId?: string; identityId?: string }): Promise<RelayPhonePass> => {
      try {
        return (await store.relayPhonePass?.({ body, ...scope })) ?? { body, kept: [] };
      } catch {
        return { body, kept: [] };
      }
    };
    /** Text kept while the sender picks a chat or a lead. The chat it goes to is checked again when it is stored. */
    const textToHold = async (text: string): Promise<string> => {
      const phones = await passPhones(text, { identityId: identity.id });
      return restoreKeptPhones(redactAccountNumbers(maskContactDetails(phones.body).text).text, phones.kept);
    };
    const wasHidden = async (text: string, conversationId: string | null | undefined): Promise<boolean> =>
      maskContactDetails((await passPhones(text, conversationId ? { conversationId } : {})).body).masked;
    const partyFor = async (conversationId: string | undefined, fallback: 'buyer' | 'vendor'): Promise<string> => {
      if (conversationId && store.chatParty) {
        try {
          const name = await store.chatParty({ identityId: identity.id, conversationId });
          if (name) return name;
        } catch {
          // the role word is enough
        }
      }
      return `the ${fallback}`;
    };

    let outbox = 0;

    /** A relay confirmation. While it can still be taken back it carries the Cancel button. */
    const confirmSent = async (key: string, sent: string, messageId: string | undefined, delivery?: string, undo?: RelayUndo): Promise<void> => {
      const seconds = undo?.state === 'held' ? (undo.seconds ?? 0) : 0;
      const body = seconds > 0 ? sendingLine(sent, seconds) : sent;
      if (!messageId || !store.cancelRelay || delivery === 'review' || undo?.state === 'off') {
        if (await writeOutbox(store, config, identity, thread.id, key, body)) outbox += 1;
        return;
      }
      const res = await store.enqueueOutbox({
        identityId: identity.id,
        threadId: thread.id,
        idempotencyKey: key,
        payload: { channel: 'whatsapp', kind: 'buttons', body, buttons: [{ id: `relay:cancel:${messageId}`, title: CANCEL_TITLE }],
          // The database starts the seconds when this has gone, and sends `sentLine` when the message itself has gone.
          ...(seconds > 0 ? { undoFor: messageId, undoSeconds: seconds, sentLine: sent } : {}) },
        status: initialOutboxStatus(config, identity.phoneE164),
      });
      if (res.inserted) outbox += 1;
    };
    const sentId = (result: { status?: string; messageId?: string }): string | undefined =>
      result.status === 'sent' ? result.messageId : undefined;

    /** Asks which chat a message is for, and keeps it for a few minutes. */
    const askWhichChat = async (all: { conversationId: string; title: string }[], payload: Record<string, unknown>): Promise<void> => {
      await store.setPendingAction?.(
        identity.id,
        'relay_chat_pick',
        payload,
        CHAT_PICK_HOLD_MINUTES,
      );
      const options = all.slice(0, 10);
      // Tell the chats apart: the other side's name (a vendor's business, a buyer's first name) and the request title.
      const parties = await Promise.all(
        options.map(async (o) => {
          try {
            return (await store.chatParty?.({ identityId: identity.id, conversationId: o.conversationId })) ?? null;
          } catch {
            return null;
          }
        }),
      );
      const partyCounts = new Map<string, number>();
      for (const name of parties) if (name) partyCounts.set(name, (partyCounts.get(name) ?? 0) + 1);
      // Two chats with the same name (one vendor, two requests) are told apart by the request title.
      const labelFor = (i: number): string => {
        const name = parties[i];
        return name && partyCounts.get(name) === 1 ? name : options[i]!.title;
      };
      const titles = pickTitles(options.map((_, i) => labelFor(i)), options.length <= 3 ? 20 : 24);
      const askBody = [
        CHAT_PICK_COPY,
        ...options.map((o, i) => `${i + 1}. ${parties[i] ? `${parties[i]}, ` : ''}${o.title}`),
      ].join('\n');
      const asked = await store.enqueueOutbox({
        identityId: identity.id,
        threadId: thread.id,
        idempotencyKey: `relay-ask:${event.wamid}`,
        payload:
          options.length <= 3
            ? {
                channel: 'whatsapp',
                kind: 'interactive_buttons',
                body: askBody,
                buttons: options.map((o, i) => ({ id: `relay:pick:${o.conversationId}`, title: titles[i] ?? `Chat ${i + 1}` })),
              }
            : {
                channel: 'whatsapp',
                kind: 'list',
                body: CHAT_PICK_COPY,
                buttonLabel: 'Choose chat',
                rows: options.map((o, i) => ({
                  id: `relay:pick:${o.conversationId}`,
                  title: titles[i] ?? `Chat ${i + 1}`,
                  description: o.title.slice(0, 72),
                })),
              },
        status: initialOutboxStatus(config, identity.phoneE164),
      });
      if (asked.inserted) outbox += 1;
      ctx.outcome = 'ambiguous';
    };

    /** Takes in a photo or voice note for one chat and tells its sender what happened to it. */
    const sendChatMedia = async (file: HeldMedia, check: ChatMediaRoute, key: string): Promise<void> => {
      const tell = async (body: string): Promise<void> => {
        if (await writeOutbox(store, config, identity, thread.id, key, body)) outbox += 1;
      };
      const conversationId = check.conversationId!;
      const planUrl = `${config.siteUrl.replace(/\/$/, '')}${check.role === 'vendor' ? '/vendor/plan/' : '/app/plan/'}`;
      ctx.conversationId = conversationId;
      if (check.role === 'vendor') await enterVendorMode();
      ctx.outcome = 'refused';
      if (!check.allowed) return tell(mediaRefusedCopy(file.kind, check.reason, check, planUrl));
      if (!media?.receiveChat) return tell(mediaOffCopy(file.kind));
      let stored: ChatMediaStored;
      try {
        stored = await media.receiveChat({ ...file, identityId: identity.id, conversationId, maxSeconds: check.maxSeconds ?? 60 });
      } catch {
        store.log(assertLogSafe({ event: 'chat_media_failed', wamid: event.wamid, code: 'failed' }));
        stored = { status: 'refused', reason: 'failed' };
      }
      if (stored.status === 'duplicate') return;
      if (stored.status !== 'stored') return tell(mediaRefusedCopy(file.kind, stored.reason, check, planUrl));
      ctx.outcome = 'routed';
      await tell(mediaStoredCopy(file.kind, await partyFor(conversationId, check.role === 'vendor' ? 'buyer' : 'vendor'), stored.units, stored.filtered === true));
    };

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
      return { outbox, quiet: 'rate_limited' };
    }

    const loginCode = store.signIn ? detectLoginCode(event.text) : null;
    const clubCode = detectClubJoinCode(event.text);
    const windowCode = event.replyId ? null : detectWindowCode(event.text);
    // A sign-in or join code is a secret: staff reading the chat never see it.
    const rawBody =
      (loginCode ? '[sign-in code]' : clubCode ? CLUB_CODE_STORED_AS : windowCode ? WINDOW_CODE_STORED_AS : plugCode ? PLUG_CODE_STORED_AS : event.text) ??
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

    ctx.messageId = messageInsert.id ?? null;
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
      return { outbox: 0, quiet: 'duplicate' };
    }

    if (store.markThreadInbound) {
      await store.markThreadInbound({
        threadId: thread.id,
        inboundAt,
        humanControlled: Boolean(thread.humanControlled),
      });
    }

    if (plugCode) await store.plugJoin?.({ identityId: identity.id, code: plugCode });

    // Sign-in comes before the menus, a staff takeover and quiet hours: the person is waiting at the screen.
    if (store.signIn && !identity.blocked && !refused) {
      const answer = loginCode || event.replyId ? null : /^\s*([12])\s*$/.exec(event.text ?? '')?.[1];
      // Swiped from a chat message, BLOCK is about that person, not about the password.
      const aboutChat = Boolean(event.contextWamid && store.isVendorMessage && (await store.isVendorMessage(identity.id, event.contextWamid)));
      const blocked = !loginCode && !aboutChat && /^\s*block\s*$/i.test(event.text ?? '') && (await store.signIn.block?.(phoneE164)) === true;
      const out = blocked
        ? { result: 'frozen' }
        : loginCode
        ? await store.signIn.code(loginCode, phoneE164, event.wamid)
        : answer
          ? await store.signIn.reply(phoneE164, answer === '1', event.wamid)
          : null;
      if (out && out.result !== 'none') {
        if (out.result === 'duplicate') return { outbox, quiet: 'duplicate' };
        if (out.result === 'locked') return { outbox, quiet: 'rate_limited' };
        if (await writeOutbox(store, config, identity, thread.id, `login:${event.wamid}`, signInCopy(out, config.siteUrl))) outbox += 1;
        return { outbox };
      }
    }

    // A stopped account gets one notice and nothing else: no chat, no request, no menu. STOP and START always work.
    if (store.accountCheck && !identity.blocked && !['stop', 'start'].includes(detectCommandKeyword(event.text) ?? '')) {
      const stopped = await store.accountCheck(identity.id);
      if (stopped) {
        if (stopped.notice && (await writeOutbox(store, config, identity, thread.id, `account:${event.wamid}`, stopped.notice, { serviceWindowOnly: true }))) outbox += 1;
        return { outbox, quiet: 'blocked', clearPayload: true };
      }
    }

    // A club join code, for the same reason. The answer is to the member's own message, so it is always inside their window.
    if (clubCode && store.clubJoin && !identity.blocked) {
      const joined = await store.clubJoin({ senderPhoneE164: phoneE164, code: clubCode, wamid: event.wamid, identityId: identity.id });
      store.log(assertLogSafe({ event: 'club_join_result', outcome: joined.outcome, side: joined.side ?? null }));
      const reply = clubJoinReply(joined);
      if (reply && (await writeOutbox(store, config, identity, thread.id, `club-join:${event.wamid}`, reply.body, {
        serviceWindowOnly: true, ...(reply.linkSide ? { clubGroupLink: reply.linkSide } : {}),
      }))) outbox += 1;
      return { outbox, clearPayload: true };
    }

    // The app's pull-up message. It only opens the window: with any code it stops here, so it never reaches another person's chat.
    if (windowCode && !identity.blocked) {
      const used = windowCode.code && store.useWindowCode
        ? await store.useWindowCode({ identityId: identity.id, code: windowCode.code, wamid: event.wamid })
        : { outcome: 'expired' as const };
      store.log(assertLogSafe({ event: 'window_code_result', outcome: used.outcome }));
      if (used.outcome === 'again') return { outbox, quiet: 'duplicate', clearPayload: true };
      const reply = used.outcome === 'opened' && 'body' in used && used.body ? used.body : WINDOW_COPY.codeExpired;
      if (await writeOutbox(store, config, identity, thread.id, `window-set:${event.wamid}`, reply, { serviceWindowOnly: true })) outbox += 1;
      return { outbox, clearPayload: true };
    }

    // A tap on the reminder before the window closes. It is for AskAlert alone, never for another person's chat.
    const reminder = /^window:(keep|stop)$/.exec(event.replyId ?? '')?.[1] as 'keep' | 'stop' | undefined;
    if (reminder && !identity.blocked && store.windowReminder) {
      const reply = await store.windowReminder(identity.id, reminder);
      if (reply && (await writeOutbox(store, config, identity, thread.id, `window-${reminder}:${event.wamid}`, reply, { serviceWindowOnly: true }))) outbox += 1;
      return { outbox };
    }

    // The answer to "I heard: ...". Yes makes it the typed request; no throws it away.
    const heard = /^voice:(yes|no)$/.exec(event.replyId ?? '')?.[1];
    let fromVoice = false;
    if (heard && !identity.blocked && store.getPendingAction && store.clearPendingAction) {
      const kept = await store.getPendingAction(identity.id);
      const words = kept?.kind === 'voice_heard' && typeof kept.payload.body === 'string' ? kept.payload.body : null;
      if (words) await store.clearPendingAction(identity.id);
      if (!words || heard === 'no') {
        const body = words ? 'No problem. Send another voice note, or type what you need.' : PICK_EXPIRED_COPY;
        if (await writeOutbox(store, config, identity, thread.id, `voice-answer:${event.wamid}`, body)) outbox += 1;
        return { outbox };
      }
      event = { ...event, kind: 'text', text: words, replyId: undefined };
      fromVoice = true;
    }

    // A photo or voice note that belongs to a buyer and vendor chat goes there, before the request flow can take it and
    // before anything reads a message without words as the end of a flow.
    if (
      store.chatMediaCheck && event.mediaRef?.id && !identity.blocked && !detectCommandKeyword(event.text)
      && (event.kind === 'image' || event.kind === 'audio' || event.kind === 'document' || event.kind === 'video')
    ) {
      const kind = event.kind === 'audio' ? 'voice' : 'image';
      const waiting = (await store.getPendingAction?.(identity.id)) ?? null;
      const say = async (body: string): Promise<InboundResult> => {
        if (await writeOutbox(store, config, identity, thread.id, `chat-media:${event.wamid}`, body)) outbox += 1;
        return { outbox };
      };
      const isFile = event.kind === 'document' || event.kind === 'video';
      if (waiting?.kind === 'buyer_ask_prompt' || waiting?.kind === 'vendor_ask_prompt') return say(isFile ? CHAT_KINDS_COPY : TEXT_FIRST_COPY);
      const replyTo = waiting?.kind === 'relay_reply' ? String(waiting.payload.conversationId ?? '') || null : null;
      // An open request, or a vendor's sign-up, takes the file unless it answers a chat message.
      const open = replyTo ? null : (await store.loadConversationState(thread.id)).session;
      const elsewhere = !replyTo && ((open !== null && open.step !== 'done' && open.step !== 'cancelled') || identity.identityState === 'vendor_intake');
      const swiped = Boolean(event.contextWamid && store.isVendorMessage && (await store.isVendorMessage(identity.id, event.contextWamid)));
      const route = await store.chatMediaCheck({
        identityId: identity.id, kind, wamid: event.wamid, contextWamid: event.contextWamid ?? null, conversationId: replyTo,
      });
      if (route.status === 'duplicate') return { outbox, quiet: 'duplicate' };
      if (!elsewhere || swiped) {
        const file: HeldMedia = {
          kind, wamid: event.wamid, graphMediaId: event.mediaRef.id,
          ...(event.mediaRef.sha256 ? { sha256Hint: event.mediaRef.sha256 } : {}),
          caption: event.text ? await textToHold(event.text) : null,
        };
        if (isFile && (route.status === 'target' || route.status === 'ask')) return say(CHAT_KINDS_COPY);
        if (route.status === 'target') {
          if (replyTo) await store.clearPendingAction?.(identity.id);
          // The support chat with staff is over once the hold is past its time; the photo's own answer says enough.
          if (!thread.staffHeld || (await store.expireHumanHold?.(thread.id, HUMAN_HOLD_HOURS))) {
            await sendChatMedia({ ...file, caption: event.text ?? null }, route, `chat-media:${event.wamid}`);
            return { outbox };
          }
        } else if (route.status === 'ask' && route.options?.length && !thread.staffHeld) {
          if (route.role === 'vendor') await enterVendorMode();
          await askWhichChat(route.options, { media: file });
          return { outbox };
        } else if (route.status === 'lead') {
          await enterVendorMode();
          return say(TEXT_FIRST_COPY);
        } else if (route.status === 'closed') {
          return say(mediaRefusedCopy(kind, 'chat_closed'));
        }
      }
      // A voice note that describes a request is part of paid plans too: nothing is downloaded or written down.
      if (event.kind === 'audio' && route.voiceAllowed === false && !thread.staffHeld && !thread.humanControlled) return say(VOICE_PAID_COPY);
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
          if (event.kind === 'audio' && store.setPendingAction) {
            // Nothing is asked for until the person has read what we heard and said it is right.
            if (store.updateMessageBody) await store.updateMessageBody(messageInsert.id, spoken);
            await store.setPendingAction(identity.id, 'voice_heard', { body: spoken.slice(0, 1500) }, DEFAULT_QUESTION_EXPIRY_MINUTES);
            const asked = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: `voice-heard:${event.wamid}`,
              payload: {
                channel: 'whatsapp', kind: 'buttons', body: `I heard: "${spoken.slice(0, 900)}"\n\nIs that right?`,
                buttons: [{ id: 'voice:yes', title: 'Yes, that is right' }, { id: 'voice:no', title: 'No, try again' }],
              },
              status: initialOutboxStatus(config, identity.phoneE164),
            });
            if (asked.inserted) outbox += 1;
            return { outbox };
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
        { optOutConfirmation: true, serviceWindowOnly: true },
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    if (keyword === 'start') {
      await store.setOptIn(identity.id, inboundAt);
      // START lifts the opt-out. It does not take a chat away from staff.
      if (store.setHumanControlled && !thread.staffHeld) {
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
      // One short answer a day, so a blocked number is not left guessing and cannot be used to flood.
      if (await writeOutbox(store, config, identity, thread.id, `blocked:${identity.id}:${inboundAt.slice(0, 10)}`, BLOCKED_COPY)) outbox += 1;
      return { outbox, quiet: 'blocked' };
    }

    // The answer to "should we still send it?": a button, or a typed yes or no while the question is open.
    const waitTap = /^wait:(send|cancel):([0-9a-f-]{36})$/.exec(event.replyId ?? '');
    const waitWord = /^\s*(yes|no)\s*$/i.exec(event.replyId ? '' : (event.text ?? ''));
    const waitId = waitTap ? waitTap[2]! : waitWord ? ((await store.pendingWaitingConfirm?.(identity.id)) ?? null) : null;
    if (waitId && store.confirmWaiting) {
      const send = waitTap ? waitTap[1] === 'send' : waitWord![1]!.toLowerCase() === 'yes';
      const result = await store.confirmWaiting({ requestId: waitId, identityId: identity.id, send });
      const body = !send && result.ok
        ? `Cancelled. Request ${result.requestRef ?? ''} was not sent to any vendor.`
        : result.ok
          ? `Done. Request ${result.requestRef ?? ''} is now going to vendors.`
          : result.reason === 'plan_limit'
            ? `You have used your plan's requests for this month, so this one is not sent yet. See ${config.siteUrl.replace(/\/$/, '')}/app/requests/`
            : 'That request is no longer waiting.';
      if (await writeOutbox(store, config, identity, thread.id, `wait-answer:${event.wamid}`, body)) outbox += 1;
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

    // Staff hold this chat. The message is stored for the desk; it is not forwarded, routed or answered by the bot.
    if (thread.staffHeld) {
      if (store.expireHumanHold && (await store.expireHumanHold(thread.id, HUMAN_HOLD_HOURS))) {
        thread.staffHeld = false;
        thread.humanControlled = false;
        if (await writeOutbox(store, config, identity, thread.id, `hold-ended:${event.wamid}`, HOLD_ENDED_COPY)) outbox += 1;
      } else {
        // Queued only as far as the owner's setting allows: the database drops it otherwise.
        await writeOutbox(store, config, identity, thread.id, `human-wait:${event.wamid}`, STAFF_HOLDING_COPY);
        return { outbox, quiet: 'human_handoff' };
      }
    }

    // BLOCK, UNBLOCK or REPORT about a chat. After STOP and a staff takeover, and before any typed step can take the word.
    const chatWord = event.replyId ? null : detectChatWord(event.text);
    if (chatWord && store.chatWord) {
      const result = await store.chatWord(identity.id, chatWord, event.contextWamid ?? null);
      if (result !== 'none') {
        if (await writeOutbox(store, config, identity, thread.id, `chat-word:${event.wamid}`, chatWordReply(chatWord, result))) outbox += 1;
        return { outbox };
      }
    }

    if (keyword === 'help') {
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `help:${event.wamid}`,
        helpBody(store.isVendorIdentity && (await store.isVendorIdentity(identity.id)) ? 'vendor' : 'buyer'),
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

    // Quote, Use my rate card and Decline, from a button (scoped to a lead, or from the closed-window alert that names none)
    // or the word "quote" typed alone. Whole message only: a sentence that holds the word is a message to the buyer.
    {
      const typedWord = (event.text ?? "").trim().toLowerCase();
      let leadCmd = event.replyId ? parseLeadActionButtonReply(event.replyId) : null;
      let pickedFor: string | null = null;
      const pickTap = event.replyId ? parseLeadPickButtonReply(event.replyId) : null;
      if (pickTap && store.getPendingAction) {
        const prior = await store.getPendingAction(identity.id);
        const wanted = prior?.kind === "vendor_lead_pick" ? prior.payload.action : null;
        if (wanted === "quote" || wanted === "rate_card" || wanted === "decline") {
          leadCmd = { action: wanted, leadId: pickTap.leadId };
          pickedFor = pickTap.leadId;
          await store.clearPendingAction?.(identity.id);
        }
      }
      const typedQuote =
        !event.replyId && !keyword && typedWord === "quote" && Boolean(store.isVendorIdentity && (await store.isVendorIdentity(identity.id)));
      if (typedQuote) leadCmd = { action: "quote", leadId: null };
      if (leadCmd && (typedQuote || pickedFor || leadCmd.leadId === null || leadCmd.action === "rate_card")) {
        await enterVendorMode();
        let leadId = leadCmd.leadId;
        if (!leadId && event.contextWamid && store.leadForWamid) leadId = await store.leadForWamid(identity.id, event.contextWamid);
        if (!leadId) {
          const open = store.listOpenVendorLeads ? await store.listOpenVendorLeads(identity.id) : [];
          if (open.length === 1) leadId = open[0]!.leadId;
          else if (open.length === 0) {
            const none =
              leadCmd.action === "decline"
                ? "There is no open lead to decline."
                : "There is no open lead to quote. When a new lead arrives, tap Quote on it. To answer a buyer, tap Reply on their message or type your message.";
            ctx.outcome = "answered";
            if (await writeOutbox(store, config, identity, thread.id, `lead-none:${event.wamid}`, none)) outbox += 1;
            return { outbox };
          } else if (store.setPendingAction) {
            const labels = await Promise.all(
              open.slice(0, 10).map(async (lead) => {
                try {
                  return (await store.leadLabel?.({ identityId: identity.id, leadId: lead.leadId })) ?? null;
                } catch {
                  return null;
                }
              }),
            );
            const counts = new Map<string, number>();
            for (const l of labels) if (l?.party) counts.set(l.party, (counts.get(l.party) ?? 0) + 1);
            const options = open.slice(0, 10).map((lead, i) => ({ lead, party: labels[i]?.party ?? null, title: labels[i]?.title ?? lead.label }));
            const names = pickTitles(
              options.map((o) => (o.party && counts.get(o.party) === 1 ? o.party : o.title)),
              options.length <= 3 ? 20 : 24,
            );
            await store.setPendingAction(identity.id, "vendor_lead_pick", { action: leadCmd.action }, CHAT_PICK_HOLD_MINUTES);
            const askBody = [LEAD_PICK_COPY, ...options.map((o, i) => `${i + 1}. ${o.party ? `${o.party}, ` : ""}${o.title}`)].join("\n");
            const asked = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: `lead-which:${event.wamid}`,
              payload:
                options.length <= 3
                  ? { channel: "whatsapp", kind: "interactive_buttons", body: askBody, buttons: options.map((o, i) => ({ id: `lead:pick:${o.lead.leadId}`, title: names[i] ?? `Lead ${i + 1}` })) }
                  : {
                      channel: "whatsapp",
                      kind: "list",
                      body: LEAD_PICK_COPY,
                      buttonLabel: "Choose lead",
                      rows: options.map((o, i) => ({ id: `lead:pick:${o.lead.leadId}`, title: names[i] ?? `Lead ${i + 1}`, description: o.title.slice(0, 72) })),
                    },
              status: initialOutboxStatus(config, identity.phoneE164),
            });
            if (asked.inserted) outbox += 1;
            ctx.outcome = "ambiguous";
            return { outbox };
          }
        }
        if (leadId) {
          if (leadCmd.action === "rate_card") {
            if (await writeOutbox(store, config, identity, thread.id, `rate-card-note:${event.wamid}`, RATE_CARD_COPY)) outbox += 1;
          }
          // The same flows the scoped buttons already use: Quote opens the quote steps, Decline declines.
          event.replyId = `lead:${leadCmd.action === "decline" ? "decline" : "quote"}:${leadId}`;
        }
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
          } else if (reply.kind === 'list') {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: 'whatsapp', kind: 'list', body: reply.body, buttonLabel: reply.buttonLabel, rows: reply.rows },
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

    const cancelTap = event.replyId ? RELAY_CANCEL.exec(event.replyId) : null;
    if (cancelTap?.[1] && store.cancelRelay) {
      const status = await store.cancelRelay({ identityId: identity.id, messageId: cancelTap[1] });
      if (await writeOutbox(store, config, identity, thread.id, `relay-cancel:${event.wamid}`, CANCEL_COPY[status])) outbox += 1;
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
        quoteId: choose.quoteId,
        listAtSeconds: choose.listAtSeconds,
      });
      // The booking records ONE payment_due notice ("You chose ... Pay ..."). In-app, push and email go out through the
      // delivery drain. The WhatsApp copy is sent here, at once, so the buyer is not left waiting for the drain, and the
      // database marks the queued WhatsApp delivery of that notice as skipped so it is never sent twice. The database gives
      // no notice for a muted request, an opted-out buyer or a repeated tap, so none is sent for those.
      if (result.ok) {
        if (result.notice && !identity.optedOutAt) {
          const link = `${config.siteUrl.replace(/\/$/, '')}${webLinks.request(choose.requestId)}`;
          const inserted = await writeOutbox(
            store,
            config,
            identity,
            thread.id,
            `choose-notice:${event.wamid}`,
            `${result.notice}\n\nOpen: ${link}`,
            { notificationEvent: 'payment_due' },
          );
          if (inserted) outbox += 1;
        }
      } else {
        // An offer that changed since the message was sent is never booked. Say so and give the current options.
        const changed = result.error === 'offer_changed';
        const link = `${config.siteUrl.replace(/\/$/, '')}${webLinks.request(choose.requestId)}`;
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `choose:${event.wamid}`,
          changed
            ? `That offer has changed since this message was sent, so nothing was booked. See the current options: ${link}`
            : 'That option is no longer available. Open the app to compare the others.',
        );
        if (inserted) outbox += 1;
      }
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
      await store.setActiveChat?.({ identityId: identity.id, conversationId: replyTo[1], source: 'reply_tap' });
      ctx.conversationId = replyTo[1];
      if (await writeOutbox(store, config, identity, thread.id, `relay-reply:${event.wamid}`, 'Type your reply. No phone numbers or payment details.')) outbox += 1;
      return { outbox };
    }

    // The answer to "Which chat is this for?": the held text goes to the chat they picked.
    const pickedChat = event.replyId ? RELAY_PICK.exec(event.replyId) : null;
    if (pickedChat?.[1] && store.relayReply && store.getPendingAction && store.clearPendingAction) {
      const held = await store.getPendingAction(identity.id);
      const heldMedia = held?.kind === 'relay_chat_pick' ? heldMediaOf(held.payload.media) : null;
      if (heldMedia && store.chatMediaCheck) {
        await store.clearPendingAction(identity.id);
        const route = await store.chatMediaCheck({ identityId: identity.id, kind: heldMedia.kind, wamid: heldMedia.wamid, contextWamid: null, conversationId: pickedChat[1] });
        if (route.status === 'duplicate') return { outbox, quiet: 'duplicate' };
        if (route.status === 'target') await sendChatMedia(heldMedia, route, `chat-media:${event.wamid}`);
        else if (await writeOutbox(store, config, identity, thread.id, `chat-media:${event.wamid}`, mediaRefusedCopy(heldMedia.kind, 'chat_closed'))) outbox += 1;
        return { outbox };
      }
      const heldBody = held?.kind === 'relay_chat_pick' && typeof held.payload.body === 'string' ? held.payload.body : null;
      if (!heldBody) {
        if (await writeOutbox(store, config, identity, thread.id, `relay-pick-expired:${event.wamid}`, PICK_EXPIRED_COPY)) outbox += 1;
        return { outbox };
      }
      await store.clearPendingAction(identity.id);
      const picked = await store.relayReply({ identityId: identity.id, body: heldBody, conversationId: pickedChat[1] });
      if (picked.role === 'vendor') await enterVendorMode();
      ctx.conversationId = picked.conversationId ?? pickedChat[1];
      ctx.outcome = picked.status === 'sent' ? 'routed' : picked.status === 'refused' ? 'refused' : 'failed';
      await confirmSent(`relay-pick-send:${event.wamid}`, relayResultReply(picked, await partyFor(picked.conversationId, picked.role === 'vendor' ? 'buyer' : 'vendor')), sentId(picked), picked.delivery, picked.undo);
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
            ? sentLine(await partyFor(relayed.conversationId, 'buyer'), await titleFor(relayed.conversationId), Boolean(relayed.filtered) || (await wasHidden(pendingBody, relayed.conversationId)))
            : relayFailureReply(relayed, 'Could not send. Try again in the app.');
          await confirmSent(`lead-pick-send:${event.wamid}`, body, relayed.ok ? relayed.messageId : undefined, undefined, relayed.ok ? relayed.undo : undefined);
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
    let pending =
      store.getPendingAction && inboundText
        ? await store.getPendingAction(identity.id)
        : null;
    // "menu" and "restart" leave a relay step. So does a new typed message while a chat question waits:
    // that message is routed afresh below.
    if (pending && (pending.kind === 'relay_reply' || pending.kind === 'relay_chat_pick') && store.clearPendingAction) {
      if (keyword || (pending.kind === 'relay_chat_pick' && !event.replyId)) {
        await store.clearPendingAction(identity.id);
        pending = null;
      }
    }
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
      ctx.conversationId = result.conversationId ?? (String(pending.payload.conversationId ?? '') || null);
      ctx.outcome = result.status === 'sent' ? 'routed' : result.status === 'refused' ? 'refused' : 'failed';
      await confirmSent(`relay-reply-send:${event.wamid}`, relayResultReply(result, await partyFor(result.conversationId, result.role === 'vendor' ? 'buyer' : 'vendor')), sentId(result), result.delivery, result.undo);
      return { outbox };
    }
    if (pending && store.relayAskMessage && store.clearPendingAction) {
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
            ? sentLine(await partyFor(relayed.conversationId, 'vendor'), await titleFor(relayed.conversationId), Boolean(relayed.filtered) || (await wasHidden(inboundText, relayed.conversationId)))
            : relayFailureReply(relayed, 'Could not send that question. Try again in the app.');
          await confirmSent(`buyer-ask-send:${event.wamid}`, body, relayed.ok ? relayed.messageId : undefined, undefined, relayed.ok ? relayed.undo : undefined);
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
            ? sentLine(await partyFor(relayed.conversationId, 'buyer'), await titleFor(relayed.conversationId), Boolean(relayed.filtered) || (await wasHidden(inboundText, relayed.conversationId)))
            : relayFailureReply(relayed, 'Could not send. Try again in the app.');
          await confirmSent(`vendor-ask-send:${event.wamid}`, body, relayed.ok ? relayed.messageId : undefined, undefined, relayed.ok ? relayed.undo : undefined);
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
              pendingBody: await textToHold(inboundText),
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

    // A chat held for the team ends by itself after 12 hours without desk activity. Say so once, then carry on.
    if (thread.humanControlled && store.expireHumanHold && (await store.expireHumanHold(thread.id, HUMAN_HOLD_HOURS))) {
      thread.humanControlled = false;
      if (await writeOutbox(store, config, identity, thread.id, `hold-ended:${event.wamid}`, HOLD_ENDED_COPY)) outbox += 1;
    }

    // "menu" and "restart" always hand a chat held by the team back to the assistant.
    if (thread.humanControlled && (keyword === 'menu' || keyword === 'restart')) {
      await store.setHumanControlled?.(thread.id, false);
      thread.humanControlled = false;
    }

    // A request draft waiting for a typed answer owns the next typed text. It reaches a vendor only when the person
    // replied to one of their messages.
    let draftClaims = false;
    if (inboundText && !event.replyId && !keyword && identity.identityState !== 'vendor_intake') {
      const state = await store.loadConversationState(thread.id);
      const open = state.session;
      if (open && open.step !== 'done' && open.step !== 'cancelled') {
        const expiryMs = (config.questionExpiryMinutes ?? DEFAULT_QUESTION_EXPIRY_MINUTES) * 60_000;
        const touched = Date.parse(state.updatedAt ?? open.updatedAt);
        const expired = Number.isFinite(touched) && Date.now() - touched > expiryMs;
        const toVendor = Boolean(
          event.contextWamid && store.isVendorMessage && (await store.isVendorMessage(identity.id, event.contextWamid)),
        );
        // Once "Continue your request?" has itself gone unanswered, nothing is waiting any more.
        draftClaims = !toVendor && !(expired && open.awaitingResumeChoice);
        const word = inboundText.toLowerCase().replace(/[^a-z]/g, '');
        const reoffer = open.awaitingResumeChoice && word !== 'continue';
        if (draftClaims && (expired || reoffer) && !thread.humanControlled) {
          const offered = promptContinueRequest(open);
          await store.saveConversationState({
            threadId: thread.id,
            session: offered.session,
            draft: offered.session.draft,
            schemaVersion: state.schemaVersion || 1,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          });
          outbox += await enqueueOutboundList(store, config, identity, thread.id, event.wamid, offered.outbound);
          return { outbox };
        }
      }
    }

    // A typed reply to an open buyer and vendor chat, before anything else can take it. An unfinished vendor intake only
    // holds the text while its last question is fresh: a counterpart message that arrived since beats a stale draft.
    let vendorText = false;
    const intakeYields =
      identity.identityState === 'vendor_intake' && store.flowYields ? await store.flowYields(identity.id) : false;
    if (
      store.relayReply &&
      !fromVoice &&
      !draftClaims &&
      inboundText &&
      !event.replyId &&
      !keyword &&
      (identity.identityState !== 'vendor_intake' || intakeYields)
    ) {
      const result = await store.relayReply({ identityId: identity.id, body: inboundText, contextWamid: event.contextWamid ?? null });
      ctx.conversationId = result.conversationId ?? null;
      if (result.status === 'ask' && result.options?.length && store.setPendingAction) {
        // Two or more chats heard from within 30 minutes: ask, and hold the text for 10.
        if (result.role === 'vendor' || result.isVendor) await enterVendorMode();
        if (await store.isRelayRefused?.(inboundText)) {
          ctx.outcome = 'refused';
          if (await writeOutbox(store, config, identity, thread.id, `relay-ask-refused:${event.wamid}`, MESSAGE_REFUSED_COPY)) outbox += 1;
          return { outbox };
        }
        await askWhichChat(result.options, { body: await textToHold(inboundText) });
        return { outbox };
      }
      if (result.status === 'lead' && result.leadId && store.resolveLeadContext && store.relayAskMessage) {
        await enterVendorMode();
        const lead = await store.resolveLeadContext({ leadId: result.leadId, identityId: identity.id });
        const relayed = lead
          ? await store.relayAskMessage({ requestId: lead.requestId, vendorProfileId: lead.vendorProfileId, body: inboundText, senderRole: 'vendor' })
          : null;
        const body = !relayed
          ? 'That request is no longer open.'
          : relayed.ok
            ? sentLine(await partyFor(relayed.conversationId, 'buyer'), await titleFor(relayed.conversationId), Boolean(relayed.filtered) || (await wasHidden(inboundText, relayed.conversationId)))
            : relayFailureReply(relayed, 'Could not send. Try again in the app.');
        await confirmSent(`lead-swipe:${event.wamid}`, body, relayed?.ok ? relayed.messageId : undefined, undefined, relayed?.ok ? relayed.undo : undefined);
        return { outbox };
      }
      if (result.status !== 'none') {
        if (result.role === 'vendor') await enterVendorMode();
        ctx.outcome = result.status === 'sent' ? 'routed' : result.status === 'refused' ? 'refused' : result.status === 'human_controlled' ? 'human_handoff' : 'failed';
        await confirmSent(`relay-text:${event.wamid}`, relayResultReply(result, await partyFor(result.conversationId, result.role === 'vendor' ? 'buyer' : 'vendor')), sentId(result), result.delivery, result.undo);
        return { outbox };
      }
      vendorText = result.isVendor === true;
    }

    // A team member holds this thread (a support request). Chat between a buyer and a vendor went through above, because it
    // is human to human. Anything else gets an answer with the next step and a recorded outcome, never silence.
    if (thread.humanControlled) {
      store.log(assertLogSafe({ event: 'human_controlled_skip', threadId: thread.id }));
      if (await writeOutbox(store, config, identity, thread.id, `human-wait:${event.wamid}`, HUMAN_WAIT_COPY)) outbox += 1;
      return { outbox, quiet: 'human_handoff' };
    }

    // "Hi" from the app's "Reopen on WhatsApp" button: it only opens the window. A live chat had its turn above, and this
    // comes before the vendor's leads, so a greeting is never sent to a buyer as a message about a lead.
    if (
      identity.userId && !draftClaims && !event.replyId && !keyword && identity.identityState !== 'vendor_intake'
      && isSimpleGreeting(event.text) && (await store.hiOpensWindow?.(identity.id))
    ) {
      if (await writeOutbox(store, config, identity, thread.id, `window:${event.wamid}`, WINDOW_COPY.hiReply, { serviceWindowOnly: true })) outbox += 1;
      return { outbox };
    }

    // Prompt 101: vendor free text → buyer_vendor when linked (after commands / human).
    if (
      store.routeVendorInbound &&
      !draftClaims &&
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
          pendingBody: await textToHold(inboundText),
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
        const line = routed.refused
          ? MESSAGE_REFUSED_COPY
          : sentLine(await partyFor(routed.conversationId, 'buyer'), await titleFor(routed.conversationId), Boolean(routed.filtered) || (await wasHidden(inboundText, routed.conversationId)));
        await confirmSent(`vendor-route:${event.wamid}`, line, routed.undo ? routed.messageId : undefined, undefined, routed.undo);
        return { outbox };
      }
    }

    const fcConfig = config.firstContactEnabled
      ? ((await store.loadFirstContactConfig?.()) ?? DEFAULT_FIRST_CONTACT_CONFIG)
      : null;

    // "LINK", "account" or the welcome's Create my account: a fresh link. MENU sends one too, after the menu.
    if (keyword === 'account' || event.replyId === FIRST_CONTACT_BUTTONS.ACCOUNT) {
      if (await writeOutbox(store, config, identity, thread.id, `account:${event.wamid}`, await accountBody(store, config, identity))) outbox += 1;
      return { outbox };
    }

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
        if (!identity.userId && (await writeOutbox(store, config, identity, thread.id, `account:${event.wamid}`, await accountBody(store, config, identity)))) {
          outbox += 1;
        }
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
      } else if (state === 'prospect' && !identity.userId && !draftClaims) {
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

    // A draft nobody touched for 24 hours expires: it never takes a new message. The payload's own clock is not
    // always there (older drafts), so the stored row's clock counts too.
    const rowAgeMs = existing.updatedAt ? Date.now() - Date.parse(existing.updatedAt) : 0;
    if (sessionBase && (isSessionStale(sessionBase) || rowAgeMs > 24 * 60 * 60 * 1000)) {
      store.log(assertLogSafe({ event: 'draft_expired', threadId: thread.id }));
      sessionBase = null;
    }

    // A draft open at its last step only takes the words that finish or change it. Any other typed text is not draft
    // input: say so and give the way out, instead of letting it finish the request (and fail on an old date).
    // "continue" typed instead of tapped.
    if (sessionBase?.awaitingResumeChoice && inboundText.toLowerCase().replace(/[^a-z]/g, '') === 'continue' && !event.replyId) {
      const resumed = advanceCapture(
        sessionBase,
        { kind: 'tap', id: encodeReplyId(sessionBase.replyVersion, 'session:resume') },
        { modes: await modesFor(identity) },
      );
      await store.saveConversationState({
        threadId: thread.id,
        session: resumed.session,
        draft: resumed.session.draft,
        schemaVersion: existing.schemaVersion || 1,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
      outbox += await enqueueOutboundList(store, config, identity, thread.id, event.wamid, resumed.outbound);
      return { outbox };
    }

    if (sessionBase && !sessionBase.awaitingResumeChoice && inboundText && !event.replyId && !keyword && sessionBase.step === 'confirm') {
      const word = inboundText.toLowerCase().replace(/[^a-z]/g, '');
      if (word === 'continue') {
        const resume = promptResumeOrRestart(sessionBase);
        const resumed = advanceCapture(
          resume.session,
          { kind: 'tap', id: encodeReplyId(resume.session.replyVersion, 'session:resume') },
          { modes: await modesFor(identity) },
        );
        await store.saveConversationState({
          threadId: thread.id,
          session: resumed.session,
          draft: resumed.session.draft,
          schemaVersion: existing.schemaVersion || 1,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        });
        outbox += await enqueueOutboundList(store, config, identity, thread.id, event.wamid, resumed.outbound);
        return { outbox };
      }
      if (word !== 'submit' && word !== 'confirm' && word !== 'edit') {
        if (await writeOutbox(store, config, identity, thread.id, `draft-open:${event.wamid}`, DRAFT_OPEN_COPY)) outbox += 1;
        return { outbox };
      }
    }

    let captureInbound =
      event.replyId === FIRST_CONTACT_BUTTONS.MAKE_REQUEST
        ? null
        : inboundEventToCapture(captureEvent);

    // Edit after the request was saved and is still waiting: open the draft again, so Submit changes that request.
    if (sessionBase?.step === 'done' && sessionBase.savedRequestId
      && (event.replyId?.endsWith(':confirm:edit') || (!event.replyId && inboundText.toLowerCase() === 'edit'))) {
      captureInbound = { kind: 'edit' };
    }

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
    let requestSaved = false;

    if (!sessionBase) {
      const started = startCapture();
      session = started.session;
      outbound = started.outbound;
      if (captureInbound) {
        const advanced = advanceCapture(session, captureInbound, { modes: await modesFor(identity) });
        session = advanced.session;
        outbound = [...outbound, ...advanced.outbound];
        draft = advanced.extracted ?? advanced.session.draft;
        completed = advanced.completed;
      }
    } else if (captureInbound) {
      const advanced = advanceCapture(sessionBase, captureInbound, { modes: await modesFor(identity) });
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
        savedRequestId: session.savedRequestId ?? null,
      });
      if (!created.ok) {
        const site = config.siteUrl.replace(/\/$/, '');
        const code = created.code;
        let body =
          'I could not save that request just now. Please try Submit again in a moment, or type Edit to change the details.';
        if (code === 'plan_limit_reached') {
          body = identity.userId
            ? `You've used your Free plan requests for this month. To upgrade, see the plans: ${site}/app/plan/`
            : `You've used your free WhatsApp asks. Create your account to keep going: ${site}/auth/sign-up/`;
        } else if (code === 'date_in_past') {
          body = 'That date is in the past. Type Edit and choose today or a later date.';
        } else if (code === 'feature_paused') {
          body = 'New requests are paused on your account. Open Account in the AskAlert app to see until when, and to ask us to look again.';
        } else if (code === 'incomplete_draft') {
          body = 'I still need a few details before I can save this. Type Edit to review.';
        }
        outbound = [{ channel: 'whatsapp', kind: 'text', body }];
      } else if (created.needsClarification) {
        // One detail is missing. Go back to that question, so the typed answer is read as the answer to it.
        const request = created.request;
        if (request.id && media?.linkPhotos) {
          await media.linkPhotos(thread.id, request.id);
        }
        const asked = resumeAtGap({ ...session, savedRequestId: request.id || session.savedRequestId });
        session = asked.session;
        draft = asked.session.draft;
        outbound = [];
        if (created.waiting) {
          outbound.push({ channel: 'whatsapp', kind: 'text', body: await waitingBody(store, config, identity, request.requestRef) });
        }
        outbound.push({ channel: 'whatsapp', kind: 'text', body: 'To find the right vendors, I need one more detail.' }, asked.message);
      } else if (created.waiting) {
        const request = created.request;
        if (media?.linkPhotos) {
          await media.linkPhotos(thread.id, request.id);
        }
        outbound = [{ channel: 'whatsapp', kind: 'text', body: await waitingBody(store, config, identity, request.requestRef) }];
        requestSaved = true;
        session = { ...session, step: 'done', draft, savedRequestId: request.id };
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
        requestSaved = true;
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

    // Their request is saved, so they have been helped. Only a number we really answer is asked, so nobody's one invitation is used up unseen.
    if (requestSaved && store.channelInvite && initialOutboxStatus(config, identity.phoneE164) === 'queued') {
      const invite = await store.channelInvite(identity.id);
      if (invite && (await writeOutbox(store, config, identity, thread.id, `channel-invite:${identity.id}`, invite))) outbox += 1;
    }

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
  let refusedAny = false;
  for (const event of parsed.inbound) {
    const result = await processInboundEvent(event, config, store, input.claude, input.media);
    inboundProcessed += 1;
    outboxWritten += result.outbox;
    if (result.retry) retryCode = result.errorCode ?? 'stt_upstream';
    // The stored webhook still holds a join code: it goes with the refused ones.
    if (result.refused || result.clearPayload || detectPlugJoin(event.text)) refusedAny = true;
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
  if (refusedAny) await store.clearWebhookPayloads?.(eventIds);

  return {
    ok: true,
    inboundProcessed,
    statusesProcessed,
    outboxWritten,
  };
}

// Re-export for store wiring / tests
export { buildCreateRequestRow };
