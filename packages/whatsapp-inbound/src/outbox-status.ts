import type { ReplyMode, WhatsAppInboundConfig } from './types';

/**
 * Prompt 51 only writes outbox rows — Prompt 52 sends.
 * Map reply mode to initial outbox status.
 */
export function initialOutboxStatus(
  config: WhatsAppInboundConfig,
  phoneE164: string,
): 'queued' | 'shadow' | 'skipped' {
  // off = process inbound, do not even record a send intent
  if (config.replyMode === 'off') {
    return 'skipped';
  }
  // shadow (or master live flag off) = record what would be sent, do not send
  if (!config.liveEnabled || config.replyMode === 'shadow') {
    return 'shadow';
  }
  if (config.replyMode === 'allowlist') {
    const allowed = config.allowlist.map((n) => n.replace(/\D/g, ''));
    const digits = phoneE164.replace(/\D/g, '');
    return allowed.includes(digits) ? 'queued' : 'skipped';
  }
  if (config.replyMode === 'live') {
    return 'queued';
  }
  return 'skipped';
}

export function parseAllowlist(raw: string | undefined): string[] {
  if (!raw?.trim()) {
    return [];
  }
  return raw
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function parseReplyMode(raw: string | undefined): ReplyMode {
  if (raw === 'off' || raw === 'shadow' || raw === 'allowlist' || raw === 'live') {
    return raw;
  }
  return 'shadow';
}
