import { isWhatsAppUserId } from '@askalert/core';
import {
  WHATSAPP_CLOUD_LIMITS,
  assertWithinLimit,
  truncateWhatsAppText,
} from './limits';

export type BuildResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * Meta takes a number in `to` and a user ID in `recipient` (from its page "Business-scoped user IDs"; the messages reference
 * does not list `recipient` yet, so sending to a user ID stays behind the whatsapp_bsuid_send switch).
 */
function base(to: string): Record<string, unknown> {
  if (isWhatsAppUserId(to)) return { messaging_product: 'whatsapp', recipient_type: 'individual', recipient: to };
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: to.replace(/\D/g, ''),
  };
}

/** POST /{phone-number-id}/messages — text body. */
export function buildTextMessage(to: string, body: string): BuildResult {
  const text = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.textBodyMaxChars);
  const check = assertWithinLimit('text_body', text, WHATSAPP_CLOUD_LIMITS.textBodyMaxChars);
  if (!check.ok) return check;
  return {
    ok: true,
    payload: {
      ...base(to),
      type: 'text',
      text: { preview_url: false, body: text },
    },
  };
}

export type ReplyButton = { id: string; title: string };

export function buildReplyButtonsMessage(
  to: string,
  body: string,
  buttons: ReplyButton[],
): BuildResult {
  if (buttons.length === 0 || buttons.length > WHATSAPP_CLOUD_LIMITS.replyButtonsMax) {
    return { ok: false, error: 'reply_buttons_count' };
  }
  const bodyText = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars);
  const check = assertWithinLimit(
    'interactive_body',
    bodyText,
    WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars,
  );
  if (!check.ok) return check;

  for (const button of buttons) {
    if (!button.id.trim()) return { ok: false, error: 'button_id_required' };
    if (button.title.length > WHATSAPP_CLOUD_LIMITS.buttonTitleMaxChars) {
      return { ok: false, error: 'button_title_too_long' };
    }
  }

  return {
    ok: true,
    payload: {
      ...base(to),
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: bodyText },
        action: {
          buttons: buttons.map((button) => ({
            type: 'reply',
            reply: {
              id: button.id,
              title: truncateWhatsAppText(button.title, WHATSAPP_CLOUD_LIMITS.buttonTitleMaxChars),
            },
          })),
        },
      },
    },
  };
}

/**
 * Free-form message with one tappable link button (WhatsApp "call to action" message).
 * Only valid inside the 24-hour window. The label is capped at 20 characters.
 */
export function buildCtaUrlMessage(
  to: string,
  body: string,
  displayText: string,
  url: string,
): BuildResult {
  const bodyText = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars);
  if (!bodyText) return { ok: false, error: 'cta_body_required' };
  const label = truncateWhatsAppText(
    displayText,
    WHATSAPP_CLOUD_LIMITS.ctaDisplayTextMaxChars,
  );
  if (!label) return { ok: false, error: 'cta_display_text_required' };
  if (!/^https:\/\/\S+$/.test(url.trim())) return { ok: false, error: 'cta_url_invalid' };

  return {
    ok: true,
    payload: {
      ...base(to),
      type: 'interactive',
      interactive: {
        type: 'cta_url',
        body: { text: bodyText },
        action: {
          name: 'cta_url',
          parameters: { display_text: label, url: url.trim() },
        },
      },
    },
  };
}

export type ListRow = { id: string; title: string; description?: string };
export type ListSection = { title?: string; rows: ListRow[] };

export function buildListMessage(
  to: string,
  body: string,
  buttonLabel: string,
  sections: ListSection[],
): BuildResult {
  const bodyText = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars);
  const label = truncateWhatsAppText(buttonLabel, WHATSAPP_CLOUD_LIMITS.listButtonLabelMaxChars);
  if (sections.length === 0 || sections.length > WHATSAPP_CLOUD_LIMITS.listSectionsMax) {
    return { ok: false, error: 'list_sections_count' };
  }
  const rowCount = sections.reduce((sum, section) => sum + section.rows.length, 0);
  if (rowCount === 0 || rowCount > WHATSAPP_CLOUD_LIMITS.listRowsMax) {
    return { ok: false, error: 'list_rows_count' };
  }

  return {
    ok: true,
    payload: {
      ...base(to),
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: bodyText },
        action: {
          button: label,
          sections: sections.map((section) => ({
            title: section.title
              ? truncateWhatsAppText(section.title, WHATSAPP_CLOUD_LIMITS.listRowTitleMaxChars)
              : undefined,
            rows: section.rows.map((row) => ({
              id: row.id,
              title: truncateWhatsAppText(row.title, WHATSAPP_CLOUD_LIMITS.listRowTitleMaxChars),
              description: row.description
                ? truncateWhatsAppText(
                    row.description,
                    WHATSAPP_CLOUD_LIMITS.listRowDescriptionMaxChars,
                  )
                : undefined,
            })),
          })),
        },
      },
    },
  };
}

export type TemplateComponent = {
  type: 'header' | 'body' | 'button';
  sub_type?: string;
  index?: string;
  parameters: Array<Record<string, unknown>>;
};

export function buildTemplateMessage(
  to: string,
  name: string,
  languageCode: string,
  components?: TemplateComponent[],
): BuildResult {
  if (!name.trim() || name.length > WHATSAPP_CLOUD_LIMITS.templateNameMaxChars) {
    return { ok: false, error: 'template_name_invalid' };
  }
  return {
    ok: true,
    payload: {
      ...base(to),
      type: 'template',
      template: {
        name,
        language: { code: languageCode },
        ...(components && components.length > 0 ? { components } : {}),
      },
    },
  };
}

export function buildImageMessage(
  to: string,
  options: { id?: string; link?: string; caption?: string },
): BuildResult {
  if (!options.id && !options.link) return { ok: false, error: 'image_id_or_link_required' };
  const image: Record<string, unknown> = options.id
    ? { id: options.id }
    : { link: options.link };
  if (options.caption) {
    image.caption = truncateWhatsAppText(options.caption, WHATSAPP_CLOUD_LIMITS.textBodyMaxChars);
  }
  return {
    ok: true,
    payload: {
      ...base(to),
      type: 'image',
      image,
    },
  };
}

export function buildDocumentMessage(
  to: string,
  options: { id?: string; link?: string; caption?: string; filename?: string },
): BuildResult {
  if (!options.id && !options.link) return { ok: false, error: 'document_id_or_link_required' };
  const document: Record<string, unknown> = options.id
    ? { id: options.id }
    : { link: options.link };
  if (options.caption) {
    document.caption = truncateWhatsAppText(
      options.caption,
      WHATSAPP_CLOUD_LIMITS.textBodyMaxChars,
    );
  }
  if (options.filename) document.filename = options.filename;
  return {
    ok: true,
    payload: {
      ...base(to),
      type: 'document',
      document,
    },
  };
}

/** Mark inbound message as read. */
export function buildMarkAsRead(messageId: string): BuildResult {
  if (!messageId.trim()) return { ok: false, error: 'message_id_required' };
  return {
    ok: true,
    payload: {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
    },
  };
}

/** Interactive Flow — behind feature flag at call site. */
export function buildFlowMessage(
  to: string,
  body: string,
  options: { flowId?: string; flowName?: string; flowToken?: string },
): BuildResult {
  if (!options.flowId && !options.flowName) {
    return { ok: false, error: 'flow_id_or_name_required' };
  }
  const bodyText = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars);
  return {
    ok: true,
    payload: {
      ...base(to),
      type: 'interactive',
      interactive: {
        type: 'flow',
        body: { text: bodyText },
        action: {
          name: 'flow',
          parameters: {
            flow_message_version: '3',
            flow_token: options.flowToken ?? 'unused',
            ...(options.flowId ? { flow_id: options.flowId } : { flow_name: options.flowName }),
            flow_cta: 'Open',
          },
        },
      },
    },
  };
}

/** Map capture / outbox intent JSON into a Graph payload. */
export function buildFromOutboxPayload(
  to: string,
  payload: Record<string, unknown>,
): BuildResult {
  const kind = String(payload.kind ?? 'text');
  if (kind === 'text') {
    return buildTextMessage(to, String(payload.body ?? ''));
  }
  if (
    (kind === 'buttons' || kind === 'interactive_buttons') &&
    Array.isArray(payload.buttons)
  ) {
    return buildReplyButtonsMessage(
      to,
      String(payload.body ?? ''),
      (payload.buttons as ReplyButton[]).map((b) => ({
        id: String(b.id),
        title: String(b.title),
      })),
    );
  }
  if (kind === 'cta_url') {
    return buildCtaUrlMessage(
      to,
      String(payload.body ?? ''),
      String(payload.displayText ?? ''),
      String(payload.url ?? ''),
    );
  }
  if (kind === 'list' && Array.isArray(payload.rows)) {
    return buildListMessage(to, String(payload.body ?? ''), String(payload.buttonLabel ?? 'Options'), [
      {
        rows: (payload.rows as ListRow[]).map((row) => ({
          id: String(row.id),
          title: String(row.title),
          description: row.description ? String(row.description) : undefined,
        })),
      },
    ]);
  }
  if (kind === 'template') {
    return buildTemplateMessage(
      to,
      String(payload.name ?? ''),
      String(payload.languageCode ?? 'en'),
      Array.isArray(payload.components)
        ? (payload.components as TemplateComponent[])
        : undefined,
    );
  }
  if (kind === 'image') {
    return buildImageMessage(to, {
      id: payload.mediaId ? String(payload.mediaId) : undefined,
      link: payload.link ? String(payload.link) : undefined,
      caption: payload.caption ? String(payload.caption) : undefined,
    });
  }
  if (kind === 'document') {
    return buildDocumentMessage(to, {
      id: payload.mediaId ? String(payload.mediaId) : undefined,
      link: payload.link ? String(payload.link) : undefined,
      caption: payload.caption ? String(payload.caption) : undefined,
      filename: payload.filename ? String(payload.filename) : undefined,
    });
  }
  // Fallback: plain text body
  if (typeof payload.body === 'string' && payload.body.trim()) {
    return buildTextMessage(to, payload.body);
  }
  return { ok: false, error: 'unsupported_outbox_kind' };
}
