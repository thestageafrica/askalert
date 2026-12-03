import type { CaptureInbound } from '@askalert/conversation';
import type { InboundEvent } from './types';

/** Map a normalised WhatsApp inbound event to the capture engine input. */
export function inboundEventToCapture(event: InboundEvent): CaptureInbound | null {
  if (event.kind === 'interactive_button' || event.kind === 'interactive_list') {
    if (!event.replyId) {
      return null;
    }
    return { kind: 'tap', id: event.replyId, title: event.text };
  }

  if (event.kind === 'text') {
    const text = (event.text ?? '').trim();
    if (!text) {
      return null;
    }
    const lower = text.toLowerCase();
    if (lower === 'cancel' || lower === 'stop capture') {
      return { kind: 'cancel' };
    }
    return { kind: 'text', text };
  }

  if (event.kind === 'flow_reply' && event.text) {
    return { kind: 'text', text: event.text };
  }

  // Media / location / reaction: capture engine treats as free text hints for now.
  if (event.kind === 'location' && event.text) {
    return { kind: 'text', text: event.text };
  }

  if (event.kind === 'image' || event.kind === 'document' || event.kind === 'video') {
    return { kind: 'text', text: event.text?.trim() || '[media]' };
  }

  if (event.kind === 'audio') {
    const spoken = event.text?.trim();
    if (spoken && spoken !== '[voice note]') {
      return { kind: 'text', text: spoken };
    }
    return { kind: 'text', text: '[voice note]' };
  }

  return null;
}
