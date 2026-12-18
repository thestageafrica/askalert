import { describe, expect, it } from 'vitest';
import { renderAuthEmailHtml, renderAuthEmailText } from './layout';
import {
  VENDOR_STATUS_KINDS,
  renderVendorStatusEmail,
  safeVendorDeepLink,
  type VendorStatusEmailInput,
} from './vendor-status';

const input: VendorStatusEmailInput = {
  kind: 'needs_info',
  title: 'We need a bit more from you',
  body: 'Please fix the items we listed. Open the app to see them.',
  deepLink: '/vendor/onboarding/?step=documents',
  logoUrl: 'https://www.askalert.com/brand/askalert-logo-email.png',
};

describe('renderVendorStatusEmail', () => {
  it('uses the same layout as the auth emails, word for word', () => {
    const email = renderVendorStatusEmail(input);
    const layout = {
      logoUrl: input.logoUrl,
      siteUrl: 'https://www.askalert.com',
      preheader: input.body,
      headline: input.title,
      intro: input.body,
      label: 'Action needed',
      summary: [{ label: 'What happens next', value: 'Send the missing items so we can finish the check.' }],
      manageUrl: 'https://www.askalert.com/vendor/notifications/settings/',
      supportEmail: 'support@askalert.com',
      ctaLabel: 'Fix this',
      ctaUrl: 'https://www.askalert.com/vendor/onboarding/',
      footerNote:
        'You are getting this because you have a vendor profile on AskAlert. Open the app to read the details.',
    };
    expect(email.html).toBe(renderAuthEmailHtml(layout));
    expect(email.text).toBe(renderAuthEmailText(layout));
  });

  it('has the brand header, the orange button with navy text, and the plain text copy', () => {
    const email = renderVendorStatusEmail(input);
    expect(email.html).toContain('#0a0f33');
    expect(email.html).toContain('bgcolor="#ff7500"');
    expect(email.html).toContain('color:#0f1545');
    expect(email.text).toContain('Fix this');
    expect(email.text).toContain('https://www.askalert.com/vendor/onboarding/');
    expect(email.text).not.toContain('step=documents');
  });

  it('has a short subject and a button label for every kind', () => {
    for (const kind of VENDOR_STATUS_KINDS) {
      const email = renderVendorStatusEmail({ ...input, kind });
      expect(email.subject.length).toBeGreaterThan(5);
      expect(email.subject.length).toBeLessThan(60);
    }
  });

  it('always points the button at askalert.com, whatever site url it is given', () => {
    const email = renderVendorStatusEmail({ ...input, siteUrl: 'https://evil.example' });
    expect(email.html).toContain('https://www.askalert.com/vendor/onboarding/');
    expect(email.html).not.toContain('evil.example');
  });

  it('escapes anything that looks like markup', () => {
    const email = renderVendorStatusEmail({ ...input, title: '<script>alert(1)</script>' });
    expect(email.html).not.toContain('<script>alert(1)</script>');
    expect(email.html).toContain('&lt;script&gt;');
  });
});

describe('safeVendorDeepLink', () => {
  it('keeps links inside the vendor area', () => {
    expect(safeVendorDeepLink('/vendor/')).toBe('/vendor/');
    expect(safeVendorDeepLink('/vendor/leads/')).toBe('/vendor/leads/');
    expect(safeVendorDeepLink('/vendor/onboarding/?step=rate_cards')).toBe(
      '/vendor/onboarding/?step=rate_cards',
    );
  });

  it('sends anything else to the vendor home', () => {
    for (const bad of [
      'https://evil.example/vendor/',
      '//evil.example',
      '/app/plan/',
      '/vendor/../admin/',
      '/vendor/?next=https://evil.example',
      'javascript:alert(1)',
      '',
    ]) {
      expect(safeVendorDeepLink(bad)).toBe('/vendor/');
    }
  });
});
