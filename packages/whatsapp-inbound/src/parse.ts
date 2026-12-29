import { z } from 'zod';
import { isWhatsAppUserId } from '@askalert/core';
import { META_FIELDS } from './meta-fields';
import type { InboundEvent, InboundKind, ParseResult, StatusEvent } from './types';

const metaTextSchema = z.object({ body: z.string().optional() }).passthrough();

const metaInteractiveSchema = z
  .object({
    type: z.string().optional(),
    button_reply: z.object({ id: z.string(), title: z.string().optional() }).optional(),
    list_reply: z.object({ id: z.string(), title: z.string().optional() }).optional(),
    nfm_reply: z
      .object({
        response_json: z.string().optional(),
        body: z.string().optional(),
        name: z.string().optional(),
      })
      .optional(),
  })
  .passthrough();

const metaMediaSchema = z
  .object({
    id: z.string().optional(),
    mime_type: z.string().optional(),
    sha256: z.string().optional(),
    caption: z.string().optional(),
  })
  .passthrough();

const metaLocationSchema = z
  .object({
    latitude: z.number(),
    longitude: z.number(),
    name: z.string().optional(),
    address: z.string().optional(),
  })
  .passthrough();

const metaReactionSchema = z
  .object({
    message_id: z.string().optional(),
    emoji: z.string().optional(),
  })
  .passthrough();

/** What each quick reply on the lead alert template does. */
const TEMPLATE_BUTTON_IDS: Record<string, string> = {
  quote: 'lead:quote',
  'use my rate card': 'lead:rate_card',
  'use rate card': 'lead:rate_card',
  'rate card': 'lead:rate_card',
  decline: 'lead:decline',
};

const metaMessageSchema = z
  .object({
    [META_FIELDS.messagePhone]: z.string().optional(),
    [META_FIELDS.messageUserId]: z.string().optional(),
    context: z.object({ id: z.string().optional() }).passthrough().optional(),
    id: z.string(),
    timestamp: z.string(),
    type: z.string().optional(),
    text: metaTextSchema.optional(),
    interactive: metaInteractiveSchema.optional(),
    /** A tap on a quick-reply button of a template message (the closed-window lead alert). */
    button: z.object({ payload: z.string().optional(), text: z.string().optional() }).passthrough().optional(),
    image: metaMediaSchema.optional(),
    audio: metaMediaSchema.optional(),
    document: metaMediaSchema.optional(),
    video: metaMediaSchema.optional(),
    location: metaLocationSchema.optional(),
    reaction: metaReactionSchema.optional(),
  })
  .passthrough();

const metaStatusErrorSchema = z
  .object({
    code: z.union([z.number(), z.string()]).optional(),
    title: z.string().optional(),
  })
  .passthrough();

const metaStatusSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    timestamp: z.string(),
    errors: z.array(metaStatusErrorSchema).optional(),
  })
  .passthrough();

const metaValueSchema = z
  .object({
    messaging_product: z.string().optional(),
    metadata: z
      .object({
        display_phone_number: z.string().optional(),
        phone_number_id: z.string().optional(),
      })
      .passthrough()
      .optional(),
    contacts: z
      .array(
        z
          .object({
            [META_FIELDS.contactPhone]: z.string().optional(),
            [META_FIELDS.contactUserId]: z.string().optional(),
            profile: z.object({ name: z.string().optional() }).passthrough().optional(),
          })
          .passthrough(),
      )
      .optional(),
    messages: z.array(metaMessageSchema).optional(),
    statuses: z.array(metaStatusSchema).optional(),
  })
  .passthrough();

const metaChangeSchema = z
  .object({
    field: z.string().optional(),
    value: metaValueSchema.optional(),
  })
  .passthrough();

const metaEntrySchema = z
  .object({
    id: z.string().optional(),
    changes: z.array(metaChangeSchema).optional(),
  })
  .passthrough();

export const metaWhatsAppWebhookSchema: z.ZodType<{
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: z.infer<typeof metaValueSchema>;
    }>;
  }>;
}> = z
  .object({
    object: z.string().optional(),
    entry: z.array(metaEntrySchema).optional(),
  })
  .passthrough();

function parseTimestamp(raw: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    return Math.floor(Date.now() / 1000);
  }
  return n;
}

function mapMessage(
  message: z.infer<typeof metaMessageSchema>,
  phoneNumberId: string,
  profileName: string | undefined,
): InboundEvent {
  const userId = message[META_FIELDS.messageUserId];
  const type = (message.type ?? 'unsupported').toLowerCase();
  const base = {
    wamid: message.id,
    waId: message[META_FIELDS.messagePhone] ?? '',
    ...(userId && isWhatsAppUserId(userId) ? { userId } : {}),
    timestamp: parseTimestamp(message.timestamp),
    phoneNumberId,
    profileName,
    ...(message.context?.id ? { contextWamid: message.context.id } : {}),
  };

  if (type === 'text') {
    return { ...base, kind: 'text', text: message.text?.body ?? '' };
  }

  if (type === 'interactive') {
    const interactive = message.interactive;
    if (interactive?.button_reply?.id) {
      return {
        ...base,
        kind: 'interactive_button',
        replyId: interactive.button_reply.id,
        text: interactive.button_reply.title,
      };
    }
    if (interactive?.list_reply?.id) {
      return {
        ...base,
        kind: 'interactive_list',
        replyId: interactive.list_reply.id,
        text: interactive.list_reply.title,
      };
    }
    if (interactive?.nfm_reply) {
      return {
        ...base,
        kind: 'flow_reply',
        text: interactive.nfm_reply.body ?? interactive.nfm_reply.response_json,
      };
    }
    return { ...base, kind: 'unsupported' };
  }

  if (type === 'button') {
    // A quick reply on a template carries its text, or the payload the template was sent with. The lead alert template names
    // no lead, so the tap is matched to the alert it answers by the message it replied to.
    const payload = (message.button?.payload ?? '').trim();
    const label = (message.button?.text ?? '').trim();
    const known = TEMPLATE_BUTTON_IDS[label.toLowerCase()];
    const replyId = payload.startsWith('lead:') ? payload : known ?? (payload || label);
    return replyId ? { ...base, kind: 'interactive_button', replyId, text: label || undefined } : { ...base, kind: 'unsupported' };
  }

  if (type === 'image') {
    return {
      ...base,
      kind: 'image',
      text: message.image?.caption,
      mediaRef: {
        id: message.image?.id,
        mimeType: message.image?.mime_type,
        sha256: message.image?.sha256,
        caption: message.image?.caption,
      },
    };
  }

  if (type === 'audio') {
    return {
      ...base,
      kind: 'audio',
      mediaRef: {
        id: message.audio?.id,
        mimeType: message.audio?.mime_type,
        sha256: message.audio?.sha256,
      },
    };
  }

  if (type === 'video') {
    return {
      ...base,
      kind: 'video',
      text: message.video?.caption,
      mediaRef: {
        id: message.video?.id,
        mimeType: message.video?.mime_type,
        sha256: message.video?.sha256,
        caption: message.video?.caption,
      },
    };
  }

  if (type === 'document') {
    return {
      ...base,
      kind: 'document',
      text: message.document?.caption,
      mediaRef: {
        id: message.document?.id,
        mimeType: message.document?.mime_type,
        sha256: message.document?.sha256,
        caption: message.document?.caption,
      },
    };
  }

  if (type === 'location' && message.location) {
    return {
      ...base,
      kind: 'location',
      location: {
        latitude: message.location.latitude,
        longitude: message.location.longitude,
        name: message.location.name,
        address: message.location.address,
      },
      text: message.location.name ?? message.location.address,
    };
  }

  if (type === 'reaction') {
    return {
      ...base,
      kind: 'reaction',
      reactionEmoji: message.reaction?.emoji,
      text: message.reaction?.emoji,
    };
  }

  return { ...base, kind: 'unsupported' satisfies InboundKind };
}

/**
 * Parse a Meta WhatsApp Cloud API webhook payload into normalised events.
 * Malformed payloads return ok:false — never throw.
 */
export function parseWhatsAppWebhook(
  payload: unknown,
  expectedPhoneNumberId: string,
): ParseResult {
  const parsed = metaWhatsAppWebhookSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, errorCode: 'malformed_payload' };
  }

  const inbound: InboundEvent[] = [];
  const statuses: StatusEvent[] = [];
  let sawOtherPhone = false;
  let sawOurPhone = false;

  for (const entry of parsed.data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value) {
        continue;
      }
      const phoneNumberId = value.metadata?.phone_number_id ?? '';
      if (expectedPhoneNumberId && phoneNumberId && phoneNumberId !== expectedPhoneNumberId) {
        sawOtherPhone = true;
        continue;
      }
      if (phoneNumberId) {
        sawOurPhone = true;
      }

      const namesBySender = new Map<string, string | undefined>();
      for (const contact of value.contacts ?? []) {
        for (const id of [contact[META_FIELDS.contactPhone], contact[META_FIELDS.contactUserId]]) if (id) namesBySender.set(id, contact.profile?.name);
      }

      for (const message of value.messages ?? []) {
        // A notice that someone changed their number is about the account, not a message to answer.
        if (message.type === 'system') continue;
        const sender = message[META_FIELDS.messagePhone] ?? message[META_FIELDS.messageUserId];
        if (!sender) continue;
        inbound.push(mapMessage(message, phoneNumberId || expectedPhoneNumberId, namesBySender.get(sender)));
      }

      for (const status of value.statuses ?? []) {
        const err = status.errors?.[0];
        statuses.push({
          wamid: status.id,
          status: status.status.toLowerCase(),
          timestamp: parseTimestamp(status.timestamp),
          errorCode: err?.code != null ? String(err.code) : undefined,
          errorTitle: err?.title,
          phoneNumberId: phoneNumberId || expectedPhoneNumberId,
        });
      }
    }
  }

  if (inbound.length === 0 && statuses.length === 0) {
    if (sawOtherPhone && !sawOurPhone) {
      return { ok: true, ignoredPhoneNumberId: true, inbound: [], statuses: [] };
    }
    // Empty but well-formed (e.g. filtered noise) — treat as success no-op.
    return { ok: true, ignoredPhoneNumberId: false, inbound: [], statuses: [] };
  }

  inbound.sort((a, b) => a.timestamp - b.timestamp || a.wamid.localeCompare(b.wamid));
  statuses.sort((a, b) => a.timestamp - b.timestamp || a.wamid.localeCompare(b.wamid));

  return {
    ok: true,
    ignoredPhoneNumberId: false,
    inbound,
    statuses,
  };
}
