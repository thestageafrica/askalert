/**
 * Meta WhatsApp Cloud API error codes → normalised AskAlert types.
 * Codes from Meta's WhatsApp Cloud API error reference / Prompt 52.
 */
export const WHATSAPP_ERROR_MAP = {
  131047: {
    type: 'reengagement_required',
    retry: false,
    markUnreachable: false,
    needsTemplate: true,
    alert: 'warn',
  },
  131026: {
    type: 'undeliverable',
    retry: false,
    markUnreachable: true,
    needsTemplate: false,
    alert: 'info',
  },
  130429: {
    type: 'rate_limited',
    retry: true,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'warn',
  },
  80007: {
    type: 'rate_limited',
    retry: true,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'warn',
  },
  131049: {
    type: 'marketing_limit',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'warn',
  },
  131051: {
    type: 'unsupported_message_type',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'warn',
  },
  132000: {
    type: 'template_error',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'error',
    disableTemplate: true,
  },
  132001: {
    type: 'template_error',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'error',
    disableTemplate: true,
  },
  132012: {
    type: 'template_error',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'error',
    disableTemplate: true,
  },
  190: {
    type: 'auth_error',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'critical',
  },
  10: {
    type: 'auth_error',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'critical',
  },
  200: {
    type: 'permission_error',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'critical',
  },
} as const;

export type WhatsAppMappedError = {
  code: number | null;
  type: string;
  retry: boolean;
  markUnreachable: boolean;
  needsTemplate: boolean;
  alert: 'info' | 'warn' | 'error' | 'critical';
  disableTemplate: boolean;
  title?: string;
};

export function mapWhatsAppError(
  code: number | string | null | undefined,
  title?: string,
): WhatsAppMappedError {
  const numeric =
    typeof code === 'number'
      ? code
      : typeof code === 'string' && code.trim() !== ''
        ? Number(code)
        : null;
  const known =
    numeric != null && Number.isFinite(numeric)
      ? WHATSAPP_ERROR_MAP[numeric as keyof typeof WHATSAPP_ERROR_MAP]
      : undefined;

  if (known) {
    return {
      code: numeric,
      type: known.type,
      retry: known.retry,
      markUnreachable: known.markUnreachable,
      needsTemplate: known.needsTemplate,
      alert: known.alert,
      disableTemplate: 'disableTemplate' in known ? Boolean(known.disableTemplate) : false,
      title,
    };
  }

  return {
    code: numeric,
    type: 'unknown_provider_error',
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: 'error',
    disableTemplate: false,
    title,
  };
}
