import { z } from 'zod';

export const inboundKindSchema = z.enum([
  'text',
  'interactive_button',
  'interactive_list',
  'flow_reply',
  'image',
  'audio',
  'document',
  'video',
  'location',
  'reaction',
  'unsupported',
]);

export type InboundKind = z.infer<typeof inboundKindSchema>;

export type InboundEvent = {
  kind: InboundKind;
  wamid: string;
  waId: string;
  timestamp: number;
  text?: string;
  replyId?: string;
  /** The message they swiped to reply to. */
  contextWamid?: string;
  mediaRef?: {
    id?: string;
    mimeType?: string;
    sha256?: string;
    caption?: string;
  };
  location?: {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
  };
  reactionEmoji?: string;
  phoneNumberId: string;
  profileName?: string;
};

export type StatusEvent = {
  wamid: string;
  status: string;
  timestamp: number;
  errorCode?: string;
  errorTitle?: string;
  phoneNumberId?: string;
};

export type ParseResult =
  | {
      ok: true;
      ignoredPhoneNumberId: boolean;
      inbound: InboundEvent[];
      statuses: StatusEvent[];
    }
  | {
      ok: false;
      errorCode: string;
    };

export const WHATSAPP_OPTIN_WORDING_VERSION = 'wa_optin_v1';

export const replyModeSchema = z.enum(['off', 'shadow', 'allowlist', 'live']);
export type ReplyMode = z.infer<typeof replyModeSchema>;

export type WhatsAppInboundConfig = {
  phoneNumberId: string;
  phoneHashSecret: string;
  liveEnabled: boolean;
  replyMode: ReplyMode;
  allowlist: string[];
  inboundRatePerMinute: number;
  siteUrl: string;
  mediaDownload: boolean;
  pilotCaptureOverride: boolean;
  firstContactEnabled?: boolean;
  /** How long a request question waits for a typed answer before "Continue your request?". Default 120. */
  questionExpiryMinutes?: number;
};
