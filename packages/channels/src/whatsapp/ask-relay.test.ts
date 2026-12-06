import { describe, expect, it } from 'vitest';
import {
  buildVendorAskTypePrompt,
  decideAskRelayDelivery,
  parseAssistSuggestionButtonReply,
  parseLeadActionButtonReply,
  parseLeadAskButtonReply,
  parseLeadPickButtonReply,
} from './ask-relay';

describe('ask-relay (Prompt 101)', () => {
  it('parses Assist Send/Edit/Skip button ids', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(parseAssistSuggestionButtonReply(`assist:send:${id}`)).toEqual({
      action: 'send',
      suggestionId: id,
    });
    expect(parseAssistSuggestionButtonReply(`assist:edit:${id}`)?.action).toBe('edit');
    expect(parseAssistSuggestionButtonReply(`assist:skip:${id}`)?.action).toBe('skip');
    expect(parseAssistSuggestionButtonReply('lead:ask')).toBeNull();
  });

  it('parses lead:ask button ids', () => {
    expect(parseLeadAskButtonReply('lead:ask')).toEqual({ leadId: null });
    expect(
      parseLeadAskButtonReply('lead:ask:11111111-1111-4111-8111-111111111111'),
    ).toEqual({ leadId: '11111111-1111-4111-8111-111111111111' });
    expect(parseLeadAskButtonReply('lead:quote')).toBeNull();
  });

  it('parses lead pick and action ids', () => {
    expect(
      parseLeadPickButtonReply('lead:pick:11111111-1111-4111-8111-111111111111'),
    ).toEqual({ leadId: '11111111-1111-4111-8111-111111111111' });
    expect(
      parseLeadActionButtonReply('lead:quote:11111111-1111-4111-8111-111111111111'),
    ).toEqual({
      action: 'quote',
      leadId: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('prefers WhatsApp when the window is open and falls back otherwise', () => {
    const base = {
      lastInboundAt: new Date().toISOString(),
      whatsappEnabled: true,
      liveEnabled: true,
      replyMode: 'live' as const,
      phoneE164: '+2348012345678',
      allowlist: new Set<string>(),
      quietHours: false,
    };
    expect(decideAskRelayDelivery(base)).toEqual({
      action: 'whatsapp',
      reason: 'window_open',
    });
    expect(
      decideAskRelayDelivery({
        ...base,
        lastInboundAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
      }),
    ).toEqual({
      action: 'fallback',
      channels: ['in_app', 'push'],
      reason: 'window_closed',
    });
    expect(
      decideAskRelayDelivery({ ...base, quietHours: true }),
    ).toEqual({
      action: 'fallback',
      channels: ['in_app'],
      reason: 'quiet_hours',
    });
  });

  it('builds the type-your-question prompt', () => {
    expect(buildVendorAskTypePrompt()).toMatch(/Type your question/i);
  });
});
