import type {
  ChannelAdapter,
  OutboundMessage,
  SendContext,
  SendResult,
} from '../types';
import { buildTextMessage } from './builders';
import { postWhatsAppGraph, type GraphClientOptions } from './http';

export type WhatsAppCloudAdapterOptions = GraphClientOptions & {
  /** When false, queue only (same as stub behaviour). */
  enabled?: boolean;
};

/**
 * Real WhatsApp Cloud API adapter.
 * send() posts a text message immediately (for relay paths).
 * Prefer the outbox worker for capture / deferred sends.
 */
export class WhatsAppCloudAdapter implements ChannelAdapter {
  readonly name = 'whatsapp_cloud';
  readonly supportsRelay = true;

  constructor(private readonly options: WhatsAppCloudAdapterOptions) {}

  async send(message: OutboundMessage, context: SendContext): Promise<SendResult> {
    if (context.channel !== 'whatsapp') {
      return {
        ok: false,
        channel: 'whatsapp',
        error: 'WhatsAppCloudAdapter only sends whatsapp channel messages.',
      };
    }
    if (this.options.enabled === false) {
      return { ok: true, channel: 'whatsapp', queued: true };
    }

    // Relay path expects E.164 in requestId or a dedicated field; callers should
    // use the outbox worker with identity phone. Here we require requestId as digits.
    const to = message.requestId ?? '';
    if (!to) {
      return { ok: false, channel: 'whatsapp', error: 'missing_recipient' };
    }

    const built = buildTextMessage(to, message.body);
    if (!built.ok) {
      return { ok: false, channel: 'whatsapp', error: built.error };
    }

    const result = await postWhatsAppGraph(this.options, built.payload);
    if (!result.ok) {
      if (result.ambiguousTimeout) {
        return {
          ok: false,
          channel: 'whatsapp',
          error: 'ambiguous_timeout',
        };
      }
      return {
        ok: false,
        channel: 'whatsapp',
        error: result.error.type,
      };
    }

    return {
      ok: true,
      channel: 'whatsapp',
      externalId: result.wamid,
    };
  }
}
