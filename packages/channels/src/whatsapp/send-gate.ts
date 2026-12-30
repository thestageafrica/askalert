import { checkEntitlement, type UserPlanState } from '@askalert/core';
import { maskContactDetails } from '../mask-contact';

export type ReplyMode = 'off' | 'shadow' | 'allowlist' | 'live';

export type SendGateConfig = {
  liveEnabled: boolean;
  replyMode: ReplyMode;
  allowlist: string[];
  /** Free-form window safety margin in ms (default 5 minutes). */
  windowSafetyMarginMs?: number;
  /** Hours for free-form customer care window (default 24). */
  customerCareWindowHours?: number;
};

export type SendGateIdentity = {
  phoneE164: string;
  /** The key of the person's WhatsApp user ID: the pilot list may name them by it instead of a number. */
  userIdKey?: string | null;
  optedOutAt: string | null;
  blocked: boolean;
  unreachable: boolean;
  lastInboundAt: string | null;
};

export type SendGateDecision =
  | { action: 'send'; mode: 'live' | 'allowlist'; body: string; masked: boolean }
  | { action: 'shadow'; body: string; masked: boolean }
  | { action: 'skip'; reason: string; body?: string; masked?: boolean }
  | { action: 'require_template'; reason: string; body: string; masked: boolean };

function digits(value: string): string {
  return value.replace(/\D/g, '');
}

/**
 * The one allowlist rule, for the send gate and every delivery decision: a number is on the list when its digits equal
 * the digits of an entry, so "+234 801 234 5678", "2348012345678" and "+2348012345678" are the same number.
 */
export function isAllowlisted(allowlist: Iterable<string>, phone: string): boolean {
  const want = digits(phone);
  if (!want) return false;
  for (const entry of allowlist) if (digits(entry) === want) return true;
  return false;
}

/**
 * The same list for the database, which compares whole numbers: "+" and the digits of each entry, so both sides recognise a number the
 * same way. Nothing is guessed: "0803..." stays "+0803...", which is nobody's number, just as the bot ignores it.
 */
export function allowlistPhones(allowlist: Iterable<string>): string[] {
  return [...new Set([...allowlist].map(digits).filter(Boolean).map((d) => `+${d}`))];
}

export function isWithinCustomerCareWindow(
  lastInboundAt: string | null,
  now = new Date(),
  options?: { windowHours?: number; safetyMarginMs?: number },
): boolean {
  if (!lastInboundAt) return false;
  const inbound = Date.parse(lastInboundAt);
  if (!Number.isFinite(inbound)) return false;
  const windowMs = (options?.windowHours ?? 24) * 60 * 60 * 1000;
  const margin = options?.safetyMarginMs ?? 5 * 60 * 1000;
  return now.getTime() - inbound < windowMs - margin;
}

/**
 * Prompt 52 send gate (a→g condensed for free-form outbox sends).
 * Template registry (Prompt 54) is consulted by the caller when require_template.
 */
export function decideSendGate(input: {
  config: SendGateConfig;
  identity: SendGateIdentity;
  body: string;
  planState: UserPlanState | null;
  /** When true, skip entitlement (pilot / already gated inbound). */
  skipEntitlement?: boolean;
  /** Only for the one answer to STOP itself. */
  allowOptedOut?: boolean;
  now?: Date;
}): SendGateDecision {
  const now = input.now ?? new Date();
  const { config, identity } = input;

  if (config.replyMode === 'off') {
    return { action: 'skip', reason: 'reply_mode_off' };
  }

  if (identity.optedOutAt && !input.allowOptedOut) {
    return { action: 'skip', reason: 'opted_out' };
  }
  if (identity.blocked) {
    return { action: 'skip', reason: 'blocked' };
  }
  if (identity.unreachable) {
    return { action: 'skip', reason: 'unreachable' };
  }

  const mask = maskContactDetails(input.body);
  const body = mask.text;

  if (!input.skipEntitlement && input.planState) {
    const entitlement = checkEntitlement(input.planState, 'send_whatsapp', { now });
    if (entitlement.outcome === 'block') {
      return { action: 'skip', reason: 'entitlement_blocked', body, masked: mask.masked };
    }
  }

  // The pilot settings decide first, for templates too: only then does the 24-hour window choose text or template.
  if (!config.liveEnabled || config.replyMode === 'shadow') {
    return { action: 'shadow', body, masked: mask.masked };
  }

  if (config.replyMode !== 'allowlist' && config.replyMode !== 'live') {
    return { action: 'skip', reason: 'unknown_mode', body, masked: mask.masked };
  }
  if (config.replyMode === 'allowlist' && ![identity.phoneE164, identity.userIdKey ?? ''].some((id) => isAllowlisted(config.allowlist, id))) {
    return { action: 'skip', reason: 'not_allowlisted', body, masked: mask.masked };
  }

  const inWindow = isWithinCustomerCareWindow(identity.lastInboundAt, now, {
    windowHours: config.customerCareWindowHours,
    safetyMarginMs: config.windowSafetyMarginMs,
  });
  if (!inWindow) {
    return {
      action: 'require_template',
      reason: 'outside_customer_care_window',
      body,
      masked: mask.masked,
    };
  }

  return { action: 'send', mode: config.replyMode, body, masked: mask.masked };
}

export function parseReplyMode(raw: string | undefined): ReplyMode {
  if (raw === 'off' || raw === 'shadow' || raw === 'allowlist' || raw === 'live') return raw;
  return 'shadow';
}

export function parseAllowlist(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}
