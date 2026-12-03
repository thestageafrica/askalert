import { publicSiteUrl } from './confirmation-url.ts';
import { renderAuthEmailHtml, renderAuthEmailText } from './layout.ts';

/**
 * Vendor status emails. They use the same layout as the auth emails (renderAuthEmailHtml and
 * renderAuthEmailText), so every AskAlert email looks and reads the same. Only the words change.
 */
export const VENDOR_STATUS_KINDS = [
  'submitted',
  'needs_info',
  'approved',
  'reinstated',
  'rejected',
  'suspended',
] as const;

export type VendorStatusKind = (typeof VENDOR_STATUS_KINDS)[number];

const COPY: Record<VendorStatusKind, { subject: string; ctaLabel: string }> = {
  submitted: { subject: 'We are checking your AskAlert profile', ctaLabel: 'See your status' },
  needs_info: { subject: 'We need a bit more from you', ctaLabel: 'Fix this' },
  approved: { subject: 'You are approved on AskAlert', ctaLabel: 'Open your leads' },
  reinstated: { subject: 'Your AskAlert account is back', ctaLabel: 'Open your leads' },
  rejected: { subject: 'An update on your AskAlert profile', ctaLabel: 'See details' },
  suspended: { subject: 'Your AskAlert vendor account is paused', ctaLabel: 'See details' },
};

const FOOTER_NOTE =
  'You are getting this because you have a vendor profile on AskAlert. Open the app to read the details.';

/** Only links inside the vendor area are allowed. Anything else goes to the vendor home. */
const SAFE_DEEP_LINK = /^\/vendor\/[a-z0-9/_-]*(\?[a-z0-9_=&-]*)?$/;

export function safeVendorDeepLink(path: string): string {
  return SAFE_DEEP_LINK.test(path) ? path : '/vendor/';
}

export type VendorStatusEmailInput = {
  kind: VendorStatusKind;
  /** The in-app notification title and body. The email says the same thing. */
  title: string;
  body: string;
  /** Path inside the app, such as /vendor/onboarding/?step=documents. */
  deepLink: string;
  logoUrl: string;
  siteUrl?: string;
};

export type VendorStatusEmail = { subject: string; html: string; text: string };

export function renderVendorStatusEmail(input: VendorStatusEmailInput): VendorStatusEmail {
  const copy = COPY[input.kind];
  const siteUrl = publicSiteUrl(input.siteUrl);
  const layout = {
    logoUrl: input.logoUrl,
    siteUrl,
    preheader: input.title,
    headline: input.title,
    intro: input.body,
    ctaLabel: copy.ctaLabel,
    ctaUrl: `${siteUrl}${safeVendorDeepLink(input.deepLink)}`,
    footerNote: FOOTER_NOTE,
  };

  return {
    subject: copy.subject,
    html: renderAuthEmailHtml(layout),
    text: renderAuthEmailText(layout),
  };
}
