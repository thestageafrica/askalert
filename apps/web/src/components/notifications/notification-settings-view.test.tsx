import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => React.createElement('a', { href, ...rest }, children as never),
}));
vi.mock('../../lib/auth/supabase-auth', () => ({ authClient: () => null }));
vi.mock('../../lib/auth/auth-provider', () => ({ useAuth: () => ({ user: null }) }));

import { NotificationSettingsView, PushTestSection } from './notification-settings-view';
import type { TestPushResult } from '../../lib/notifications/prefs';

describe('Notification settings page', () => {
  for (const mode of ['buyer', 'vendor'] as const) {
    it(`${mode}: three masters, eight grouped switches, the locked line, 44px touch targets, one narrow column`, () => {
      const html = renderToStaticMarkup(<NotificationSettingsView mode={mode} />);
      expect((html.match(/role="switch"/g) ?? []).length).toBe(3 + 8);
      expect(html).toContain('Always sent: sign-in, security, payments');
      expect(html).toContain('Send a test');
      expect(html).toContain(mode === 'vendor' ? 'Messages from buyers' : 'Messages from vendors');
      // Every switch button and the back link are at least 44px (min-h-11), and the page is a single column that never exceeds max-w-xl.
      expect((html.match(/min-h-11/g) ?? []).length).toBeGreaterThanOrEqual(11);
      expect(html).toContain('max-w-xl');
      expect(html).not.toMatch(/\bw-\[?\d{4,}/);
      expect(html).not.toMatch(/escrow|\bhold|\bheld\b|protected|staged|paystack|budget/i);
    });
  }
});

describe('Push test section states', () => {
  const idle = { state: 'idle' } as const;
  const render = (props: Partial<React.ComponentProps<typeof PushTestSection>>) =>
    renderToStaticMarkup(
      <PushTestSection masterOn device="subscribed" test={idle} turnOnNote={null} turningOn={false} onSend={() => undefined} onTurnOn={() => undefined} {...props} />,
    );
  const done = (over: Partial<TestPushResult>) => ({
    state: 'done' as const,
    result: { ok: false, reason: 'send_failed' as const, tried: 0, accepted: 0, failed: 0, removed: 0, errorCodes: {}, retryAfterSeconds: null, ...over },
  });

  it('subscribed device: says so and offers no Turn on button', () => {
    const html = render({});
    expect(html).toContain('This device is subscribed');
    expect(html).not.toContain('Turn on');
  });

  it('not subscribed: says so, with a 44px Turn on button', () => {
    const html = render({ device: 'not_subscribed' });
    expect(html).toContain('This device is not subscribed');
    expect(html).toMatch(/min-h-11[^>]*>Turn on</);
    expect(render({ device: 'not_subscribed', turningOn: true })).toContain('Turning on…');
    expect(render({ device: 'checking' })).toContain('Checking this device');
  });

  it('push switched off: the test button is disabled and says why', () => {
    const html = render({ masterOn: false });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Send a test</);
    expect(html).toContain('Push is switched off');
  });

  it('results: sent only with an accepted send; otherwise the specific reason', () => {
    expect(render({ test: done({ ok: true, reason: 'sent', tried: 2, accepted: 1, failed: 1 }) })).toContain('Sent to 1 of 2 devices');
    expect(render({ test: done({ reason: 'no_subscription' }) })).toContain('No device is subscribed');
    expect(render({ test: done({ reason: 'too_soon', retryAfterSeconds: 20 }) })).toContain('wait 20 seconds');
    const failed = render({ test: done({ tried: 1, failed: 1, errorCodes: { '500': 1 } }) });
    expect(failed).toContain('did not accept');
    expect(failed).not.toContain('Sent to');
    expect(render({ test: { state: 'sending' } })).toContain('Sending…');
  });
});
