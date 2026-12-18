import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => React.createElement('a', { href, ...rest }, children as never),
}));
vi.mock('../../lib/auth/supabase-auth', () => ({ authClient: () => null }));

import { NotificationSettingsView } from './notification-settings-view';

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
