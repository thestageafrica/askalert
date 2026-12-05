import { describe, expect, it } from 'vitest';
import { buildAmbiguityPrompt, pickOutboundChannel } from './channel-ladder';

describe('pickOutboundChannel', () => {
  it('prefers in_app when recently active', () => {
    expect(
      pickOutboundChannel({
        preference: 'in_app',
        presence: { in_app_recent_minutes: 5, whatsapp_window_open: true },
      }),
    ).toBe('in_app');
  });

  it('falls back to push when whatsapp window is closed', () => {
    expect(
      pickOutboundChannel({
        preference: 'whatsapp',
        presence: { whatsapp_window_open: false, in_app_recent_minutes: 120 },
      }),
    ).toBe('push');
  });

  it('skips push during quiet hours', () => {
    expect(
      pickOutboundChannel({
        preference: 'push',
        quiet_hours: true,
        presence: { whatsapp_window_open: false },
      }),
    ).toBe('email');
  });
});

describe('buildAmbiguityPrompt', () => {
  it('lists request options', () => {
    const text = buildAmbiguityPrompt([
      { request_id: 'a', label: 'AA-PLUMB (open)' },
      { request_id: 'b', label: 'AA-TAP (open)' },
    ]);
    expect(text).toContain('Which request is this about?');
    expect(text).toContain('AA-PLUMB');
  });
});